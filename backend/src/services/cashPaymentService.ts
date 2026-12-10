import crypto from 'node:crypto';
import { envConfig } from '../config/env.ts';
import { getCashPaymentDb, openCashPaymentDb } from './cashPaymentDb.ts';
import {
  maskPhoneNumber,
  normalizePhoneE164,
  sendCashConfirmationSms,
  type CashSmsDeliveryAdapter,
} from './smsService.ts';

export type CashOtpStatus = 'ACTIVE' | 'CONSUMED' | 'EXPIRED' | 'SUPERSEDED' | 'LOCKED';
export type CashPaymentStatus =
  | 'AWAITING_WORKER_CONFIRMATION'
  | 'CONFIRMED'
  | 'DISPUTED'
  | 'NO_RESPONSE';
export type CashNotificationStatus =
  | 'SCHEDULED'
  | 'SENDING'
  | 'SENT'
  | 'RETRY_PENDING'
  | 'FAILED';
export type CashDisputeStatus = 'OPEN' | 'UNDER_INVESTIGATION' | 'RESOLVED';

export interface WorkerCashOtpResult {
  ok: true;
  otpId: string;
  workerId: string;
  workerName: string;
  code: string;
  status: 'ACTIVE';
  createdAt: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface CashPaymentTransactionDTO {
  id: string;
  transactionReference: string;
  builderId: string;
  builderName: string;
  workerId: string;
  workerName: string;
  maskedWorkerPhone: string;
  siteId: string;
  siteName: string;
  amountInr: number;
  paymentMethod: 'CASH';
  status: CashPaymentStatus;
  initiatedAt: string;
  scheduledConfirmationAt: string;
  responseDeadlineAt: string;
  workerConfirmedAt: string | null;
  workerResponse: 'RECEIVED' | 'NOT_RECEIVED' | null;
  disputeReason: string | null;
  disputeId: string | null;
  disputeStatus: CashDisputeStatus | null;
  createdAt: string;
  updatedAt: string;
  notification: {
    id: string;
    notificationType: string;
    scheduledAt: string;
    sentAt: string | null;
    deliveryStatus: CashNotificationStatus;
    twilioMessageSid: string | null;
    retryCount: number;
    maxRetries: number;
    nextRetryAt: string | null;
    lastError: string | null;
  } | null;
}

export interface CashPaymentAuditLogDTO {
  id: string;
  transactionId: string | null;
  workerId: string | null;
  builderId: string | null;
  actorUid: string;
  actorRole: string;
  eventType: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export const WORKER_CASH_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const WORKER_CASH_OTP_MAX_ATTEMPTS = 5;
const CASH_OTP_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const CASH_OTP_MAX_VERIFY_ATTEMPTS_PER_WINDOW = 10;
const SMS_RETRY_BASE_MS = 5 * 60 * 1000; // 5 minutes exponential backoff

const verifyRateBuckets = new Map<string, number[]>();

function hashCashOtp(code: string, salt: string): string {
  return crypto.scryptSync(code, salt, 32).toString('hex');
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function makeTransactionReference(nowMs: number): string {
  const datePart = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `BB-CASH-${datePart}-${randPart}`;
}

function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs: number,
): { allowed: boolean; retryAfterSeconds: number } {
  const existing = (verifyRateBuckets.get(key) || []).filter((ts) => nowMs - ts < windowMs);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] || nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    verifyRateBuckets.set(key, existing);
    return { allowed: false, retryAfterSeconds };
  }
  existing.push(nowMs);
  verifyRateBuckets.set(key, existing);
  return { allowed: true, retryAfterSeconds: 0 };
}

function appendAuditLog(params: {
  transactionId?: string | null;
  workerId?: string | null;
  builderId?: string | null;
  actorUid: string;
  actorRole: string;
  eventType: string;
  details: Record<string, unknown>;
  nowIso: string;
}): void {
  const db = getCashPaymentDb();
  // Defensive sanitization: never write raw OTP codes or secrets to audit logs
  const safeDetails = { ...params.details };
  delete safeDetails.otpCode;
  delete safeDetails.code;
  delete safeDetails.hashedOtp;

  db.prepare(
    `INSERT INTO cash_payment_audit_logs
      (id, transaction_id, worker_id, builder_id, actor_uid, actor_role, event_type, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    makeId('caud'),
    params.transactionId ?? null,
    params.workerId ?? null,
    params.builderId ?? null,
    params.actorUid,
    params.actorRole,
    params.eventType,
    JSON.stringify(safeDetails),
    params.nowIso,
  );
}

interface JoinedTransactionRow {
  id: string;
  transaction_reference: string;
  builder_id: string;
  builder_name: string;
  worker_id: string;
  worker_name: string;
  worker_phone_e164: string;
  site_id: string;
  site_name: string;
  amount_inr: number;
  payment_method: 'CASH';
  status: CashPaymentStatus;
  initiated_at: string;
  scheduled_confirmation_at: string;
  response_deadline_at: string;
  worker_confirmed_at: string | null;
  worker_response: 'RECEIVED' | 'NOT_RECEIVED' | null;
  dispute_reason: string | null;
  dispute_id: string | null;
  dispute_status: CashDisputeStatus | null;
  created_at: string;
  updated_at: string;
  notif_id: string | null;
  notif_type: string | null;
  notif_scheduled_at: string | null;
  notif_sent_at: string | null;
  notif_delivery_status: CashNotificationStatus | null;
  notif_twilio_sid: string | null;
  notif_retry_count: number | null;
  notif_max_retries: number | null;
  notif_next_retry_at: string | null;
  notif_last_error: string | null;
}

const SELECT_JOINED_TX_SQL = `
  SELECT
    t.id,
    t.transaction_reference,
    t.builder_id,
    t.builder_name,
    t.worker_id,
    t.worker_name,
    t.worker_phone_e164,
    t.site_id,
    t.site_name,
    t.amount_inr,
    t.payment_method,
    t.status,
    t.initiated_at,
    t.scheduled_confirmation_at,
    t.response_deadline_at,
    t.worker_confirmed_at,
    t.worker_response,
    t.dispute_reason,
    t.dispute_id,
    d.status AS dispute_status,
    t.created_at,
    t.updated_at,
    n.id AS notif_id,
    n.notification_type AS notif_type,
    n.scheduled_at AS notif_scheduled_at,
    n.sent_at AS notif_sent_at,
    n.delivery_status AS notif_delivery_status,
    n.twilio_message_sid AS notif_twilio_sid,
    n.retry_count AS notif_retry_count,
    n.max_retries AS notif_max_retries,
    n.next_retry_at AS notif_next_retry_at,
    n.last_error AS notif_last_error
  FROM cash_payment_transactions t
  LEFT JOIN cash_payment_notifications n ON n.transaction_id = t.id
  LEFT JOIN cash_payment_disputes d ON d.transaction_id = t.id
`;

function mapJoinedRow(row: JoinedTransactionRow): CashPaymentTransactionDTO {
  return {
    id: row.id,
    transactionReference: row.transaction_reference,
    builderId: row.builder_id,
    builderName: row.builder_name,
    workerId: row.worker_id,
    workerName: row.worker_name,
    maskedWorkerPhone: maskPhoneNumber(row.worker_phone_e164),
    siteId: row.site_id,
    siteName: row.site_name,
    amountInr: Number(row.amount_inr),
    paymentMethod: 'CASH',
    status: row.status,
    initiatedAt: row.initiated_at,
    scheduledConfirmationAt: row.scheduled_confirmation_at,
    responseDeadlineAt: row.response_deadline_at,
    workerConfirmedAt: row.worker_confirmed_at,
    workerResponse: row.worker_response,
    disputeReason: row.dispute_reason,
    disputeId: row.dispute_id,
    disputeStatus: row.dispute_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    notification: row.notif_id
      ? {
          id: row.notif_id,
          notificationType: row.notif_type || 'CASH_PAYMENT_CONFIRMATION_SMS',
          scheduledAt: row.notif_scheduled_at || row.scheduled_confirmation_at,
          sentAt: row.notif_sent_at,
          deliveryStatus: row.notif_delivery_status || 'SCHEDULED',
          twilioMessageSid: row.notif_twilio_sid,
          retryCount: Number(row.notif_retry_count ?? 0),
          maxRetries: Number(row.notif_max_retries ?? 3),
          nextRetryAt: row.notif_next_retry_at,
          lastError: row.notif_last_error,
        }
      : null,
  };
}

/**
 * PART 2 (Worker-side): Securely generates a single-use 6-digit cash payment verification OTP
 * bound exclusively to the authenticated worker. Never logged or exposed to builder APIs.
 */
export function generateWorkerCashOtp(params: {
  workerId: string;
  workerName: string;
  actorUid: string;
  ttlMs?: number;
  nowMs?: number;
}): WorkerCashOtpResult {
  const db = getCashPaymentDb();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlMs =
    typeof params.ttlMs === 'number' && params.ttlMs > 0 ? params.ttlMs : WORKER_CASH_OTP_TTL_MS;
  const expiresIso = new Date(nowMs + ttlMs).toISOString();

  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const hashedOtp = hashCashOtp(code, salt);
  const otpId = makeId('cotp');

  db.exec('BEGIN IMMEDIATE');
  try {
    // Supersede any previous active cash OTPs belonging exclusively to this worker
    db.prepare(
      `UPDATE worker_cash_otps
       SET status = 'SUPERSEDED'
       WHERE worker_id = ? AND status = 'ACTIVE'`,
    ).run(params.workerId);

    db.prepare(
      `INSERT INTO worker_cash_otps
        (id, worker_id, worker_name, hashed_otp, salt, status, attempt_count, created_at, expires_at, consumed_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, NULL)`,
    ).run(otpId, params.workerId, params.workerName.slice(0, 100), hashedOtp, salt, nowIso, expiresIso);

    appendAuditLog({
      workerId: params.workerId,
      actorUid: params.actorUid,
      actorRole: 'worker',
      eventType: 'OTP_GENERATED',
      details: {
        otpId,
        expiresAt: expiresIso,
        ttlSeconds: Math.round(ttlMs / 1000),
      },
      nowIso,
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    ok: true,
    otpId,
    workerId: params.workerId,
    workerName: params.workerName.slice(0, 100),
    code,
    status: 'ACTIVE',
    createdAt: nowIso,
    expiresAt: expiresIso,
    ttlSeconds: Math.round(ttlMs / 1000),
  };
}

/**
 * Returns non-secret metadata for the worker's currently active cash OTP (never returns the code after generation,
 * and strictly scoped to the worker's own ID).
 */
export function getActiveWorkerCashOtpMeta(workerId: string, nowMs: number = Date.now()) {
  const db = getCashPaymentDb();
  const row = db
    .prepare(
      `SELECT id, worker_id, worker_name, status, attempt_count, created_at, expires_at, consumed_at
       FROM worker_cash_otps
       WHERE worker_id = ?
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .get(workerId) as
    | {
        id: string;
        worker_id: string;
        worker_name: string;
        status: CashOtpStatus;
        attempt_count: number;
        created_at: string;
        expires_at: string;
        consumed_at: string | null;
      }
    | undefined;

  if (!row) return null;

  const expiresMs = Date.parse(row.expires_at);
  const effectiveStatus: CashOtpStatus =
    row.status === 'ACTIVE' && expiresMs <= nowMs ? 'EXPIRED' : row.status;

  return {
    otpId: row.id,
    workerId: row.worker_id,
    workerName: row.worker_name,
    status: effectiveStatus,
    attemptCount: row.attempt_count,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    remainingSeconds:
      effectiveStatus === 'ACTIVE' ? Math.max(0, Math.ceil((expiresMs - nowMs) / 1000)) : 0,
  };
}

export interface InitiateCashPaymentParams {
  builderId: string;
  builderName: string;
  workerId: string;
  workerName: string;
  workerPhoneRaw: string;
  siteId: string;
  siteName: string;
  amountInr: number;
  otpCode: string;
  idempotencyKey?: string;
  delayMinutesOverride?: number; // Strictly internal test hook (clamped 120-180 in production)
  deadlineHoursOverride?: number; // Strictly internal test hook
  nowMs?: number;
}

/**
 * PART 2 (Builder-side Stage 1): Atomically verifies the selected worker's single-use 6-digit OTP,
 * consumes it, records the cash payment as AWAITING_WORKER_CONFIRMATION, schedules the delayed
 * Twilio confirmation SMS (default 2h 30m), and writes audit log entries.
 */
export function initiateCashPaymentStage1(params: InitiateCashPaymentParams):
  | {
      ok: true;
      idempotentReplay: boolean;
      message: string;
      transaction: CashPaymentTransactionDTO;
    }
  | {
      ok: false;
      statusCode: number;
      codeError: string;
      remainingAttempts?: number;
      retryAfterSeconds?: number;
      error: string;
    } {
  const db = getCashPaymentDb();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // 1. Validate inputs strictly on the server
  if (
    !params.builderId.trim() ||
    !params.workerId.trim() ||
    !params.siteId.trim() ||
    !params.siteName.trim()
  ) {
    return {
      ok: false,
      statusCode: 400,
      codeError: 'INVALID_PAYMENT_DETAILS',
      error: 'Valid builder, worker, and site identifiers are required.',
    };
  }

  if (!Number.isFinite(params.amountInr) || params.amountInr < 1 || params.amountInr > 500_000) {
    return {
      ok: false,
      statusCode: 400,
      codeError: 'INVALID_AMOUNT',
      error: 'Enter a valid cash payment amount between ₹1 and ₹5,00,000.',
    };
  }

  const workerPhoneE164 = normalizePhoneE164(params.workerPhoneRaw || '');
  if (!workerPhoneE164) {
    return {
      ok: false,
      statusCode: 400,
      codeError: 'INVALID_WORKER_PHONE',
      error:
        'A valid worker phone number in E.164 format (e.g. +919876543210) is required to schedule Stage 2 Twilio SMS confirmation.',
    };
  }

  const cleanOtp = (params.otpCode || '').trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return {
      ok: false,
      statusCode: 400,
      codeError: 'INVALID_OTP_FORMAT',
      error: 'Enter the 6-digit verification OTP displayed in the worker portal.',
    };
  }

  const cleanIdempotencyKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim().length >= 4
      ? params.idempotencyKey.trim().slice(0, 128)
      : null;

  // 2. Idempotency check BEFORE consuming rate limit or OTP
  if (cleanIdempotencyKey) {
    const existingRow = db
      .prepare(
        `${SELECT_JOINED_TX_SQL}
         WHERE t.builder_id = ? AND t.idempotency_key = ?
         LIMIT 1`,
      )
      .get(params.builderId, cleanIdempotencyKey) as JoinedTransactionRow | undefined;

    if (existingRow) {
      return {
        ok: true,
        idempotentReplay: true,
        message:
          'Cash payment initiated successfully. Final confirmation will be requested from the worker shortly.',
        transaction: mapJoinedRow(existingRow),
      };
    }
  }

  // 3. Rate limit OTP verification attempts per (builder, worker)
  const rate = checkRateLimit(
    `cashverify:${params.builderId}:${params.workerId}`,
    CASH_OTP_MAX_VERIFY_ATTEMPTS_PER_WINDOW,
    CASH_OTP_RATE_WINDOW_MS,
    nowMs,
  );
  if (!rate.allowed) {
    appendAuditLog({
      workerId: params.workerId,
      builderId: params.builderId,
      actorUid: params.builderId,
      actorRole: 'builder',
      eventType: 'PAYMENT_INITIATION_FAILED',
      details: { reason: 'RATE_LIMITED', siteId: params.siteId, amountInr: params.amountInr },
      nowIso,
    });
    return {
      ok: false,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: rate.retryAfterSeconds,
      error: `Too many OTP verification attempts for this worker. Wait ${rate.retryAfterSeconds}s and try again.`,
    };
  }

  // 4. Atomic OTP lookup, verification, consumption, transaction & scheduled SMS creation
  db.exec('BEGIN IMMEDIATE');
  try {
    // Re-check idempotency inside lock to eliminate race conditions
    if (cleanIdempotencyKey) {
      const lockedExisting = db
        .prepare(
          `${SELECT_JOINED_TX_SQL}
           WHERE t.builder_id = ? AND t.idempotency_key = ?
           LIMIT 1`,
        )
        .get(params.builderId, cleanIdempotencyKey) as JoinedTransactionRow | undefined;
      if (lockedExisting) {
        db.exec('COMMIT');
        return {
          ok: true,
          idempotentReplay: true,
          message:
            'Cash payment initiated successfully. Final confirmation will be requested from the worker shortly.',
          transaction: mapJoinedRow(lockedExisting),
        };
      }
    }

    // Fetch ONLY the latest OTP belonging exclusively to the selected worker
    const otpRow = db
      .prepare(
        `SELECT id, worker_id, hashed_otp, salt, status, attempt_count, expires_at, consumed_at
         FROM worker_cash_otps
         WHERE worker_id = ?
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .get(params.workerId) as
      | {
          id: string;
          worker_id: string;
          hashed_otp: string;
          salt: string;
          status: CashOtpStatus;
          attempt_count: number;
          expires_at: string;
          consumed_at: string | null;
        }
      | undefined;

    if (!otpRow) {
      appendAuditLog({
        workerId: params.workerId,
        builderId: params.builderId,
        actorUid: params.builderId,
        actorRole: 'builder',
        eventType: 'OTP_VERIFICATION_FAILED',
        details: { reason: 'OTP_NOT_FOUND', siteId: params.siteId, amountInr: params.amountInr },
        nowIso,
      });
      db.exec('COMMIT');
      return {
        ok: false,
        statusCode: 404,
        codeError: 'OTP_NOT_FOUND',
        error:
          'No active cash payment OTP exists for this worker. Ask the worker to generate a 6-digit OTP in their portal.',
      };
    }

    if (otpRow.status === 'CONSUMED') {
      appendAuditLog({
        workerId: params.workerId,
        builderId: params.builderId,
        actorUid: params.builderId,
        actorRole: 'builder',
        eventType: 'OTP_VERIFICATION_FAILED',
        details: { otpId: otpRow.id, reason: 'OTP_ALREADY_USED', siteId: params.siteId },
        nowIso,
      });
      db.exec('COMMIT');
      return {
        ok: false,
        statusCode: 409,
        codeError: 'OTP_ALREADY_USED',
        error:
          'This worker OTP has already been used for a cash payment. Ask the worker to generate a new 6-digit OTP.',
      };
    }

    if (otpRow.status === 'LOCKED' || otpRow.attempt_count >= WORKER_CASH_OTP_MAX_ATTEMPTS) {
      appendAuditLog({
        workerId: params.workerId,
        builderId: params.builderId,
        actorUid: params.builderId,
        actorRole: 'builder',
        eventType: 'OTP_VERIFICATION_FAILED',
        details: { otpId: otpRow.id, reason: 'OTP_LOCKED', siteId: params.siteId },
        nowIso,
      });
      db.exec('COMMIT');
      return {
        ok: false,
        statusCode: 429,
        codeError: 'OTP_LOCKED',
        error:
          'This worker OTP was locked after too many incorrect attempts. Ask the worker to generate a fresh code.',
      };
    }

    if (otpRow.status === 'EXPIRED' || Date.parse(otpRow.expires_at) <= nowMs) {
      db.prepare(`UPDATE worker_cash_otps SET status = 'EXPIRED' WHERE id = ?`).run(otpRow.id);
      appendAuditLog({
        workerId: params.workerId,
        builderId: params.builderId,
        actorUid: params.builderId,
        actorRole: 'builder',
        eventType: 'OTP_VERIFICATION_FAILED',
        details: { otpId: otpRow.id, reason: 'OTP_EXPIRED', siteId: params.siteId },
        nowIso,
      });
      db.exec('COMMIT');
      return {
        ok: false,
        statusCode: 410,
        codeError: 'OTP_EXPIRED',
        error: 'This worker cash OTP has expired. Ask the worker to generate a fresh 6-digit OTP.',
      };
    }

    if (otpRow.status !== 'ACTIVE') {
      appendAuditLog({
        workerId: params.workerId,
        builderId: params.builderId,
        actorUid: params.builderId,
        actorRole: 'builder',
        eventType: 'OTP_VERIFICATION_FAILED',
        details: { otpId: otpRow.id, reason: `OTP_STATUS_${otpRow.status}`, siteId: params.siteId },
        nowIso,
      });
      db.exec('COMMIT');
      return {
        ok: false,
        statusCode: 410,
        codeError: 'OTP_INACTIVE',
        error: 'This worker OTP is no longer active. Ask the worker for their latest 6-digit OTP.',
      };
    }

    // Timing-safe hash verification against the selected worker's OTP only
    const submittedHash = Buffer.from(hashCashOtp(cleanOtp, otpRow.salt), 'hex');
    const expectedHash = Buffer.from(otpRow.hashed_otp, 'hex');
    const isMatch =
      submittedHash.length === expectedHash.length &&
      crypto.timingSafeEqual(submittedHash, expectedHash);

    if (!isMatch) {
      const nextAttempts = otpRow.attempt_count + 1;
      const nextStatus: CashOtpStatus =
        nextAttempts >= WORKER_CASH_OTP_MAX_ATTEMPTS ? 'LOCKED' : 'ACTIVE';
      db.prepare(
        `UPDATE worker_cash_otps SET attempt_count = ?, status = ? WHERE id = ?`,
      ).run(nextAttempts, nextStatus, otpRow.id);

      const remaining = Math.max(0, WORKER_CASH_OTP_MAX_ATTEMPTS - nextAttempts);
      appendAuditLog({
        workerId: params.workerId,
        builderId: params.builderId,
        actorUid: params.builderId,
        actorRole: 'builder',
        eventType: 'OTP_VERIFICATION_FAILED',
        details: {
          otpId: otpRow.id,
          reason: 'INVALID_OTP',
          attemptCount: nextAttempts,
          remainingAttempts: remaining,
          siteId: params.siteId,
          amountInr: params.amountInr,
        },
        nowIso,
      });
      db.exec('COMMIT');

      return {
        ok: false,
        statusCode: remaining === 0 ? 429 : 400,
        codeError: remaining === 0 ? 'OTP_LOCKED' : 'INVALID_OTP',
        remainingAttempts: remaining,
        error:
          remaining > 0
            ? `Incorrect worker OTP. Verify you selected the right worker and entered their current 6-digit code (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`
            : 'Incorrect OTP. Maximum attempts reached—ask the worker to generate a new 6-digit OTP.',
      };
    }

    // Atomically consume OTP (guarding status='ACTIVE')
    const consumeRes = db
      .prepare(
        `UPDATE worker_cash_otps
         SET status = 'CONSUMED', consumed_at = ?, attempt_count = attempt_count + 1
         WHERE id = ? AND status = 'ACTIVE'`,
      )
      .run(nowIso, otpRow.id);

    if (consumeRes.changes !== 1) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 409,
        codeError: 'OTP_ALREADY_USED',
        error: 'This worker OTP was already consumed.',
      };
    }

    // Schedule delayed Stage 2 Twilio SMS (default 150 min = 2h 30m, configurable 120–180 min)
    const delayMinutes =
      typeof params.delayMinutesOverride === 'number' && params.delayMinutesOverride >= 0
        ? params.delayMinutesOverride
        : envConfig.cashConfirmationSmsDelayMinutes;
    const deadlineHours =
      typeof params.deadlineHoursOverride === 'number' && params.deadlineHoursOverride > 0
        ? params.deadlineHoursOverride
        : envConfig.cashConfirmationResponseDeadlineHours;

    const scheduledMs = nowMs + delayMinutes * 60_000;
    const deadlineMs = scheduledMs + deadlineHours * 3_600_000;
    const scheduledIso = new Date(scheduledMs).toISOString();
    const deadlineIso = new Date(deadlineMs).toISOString();

    const txId = makeId('ctx');
    const txRef = makeTransactionReference(nowMs);
    const notifId = makeId('cnot');
    const roundedAmount = Math.round(params.amountInr * 100) / 100;

    db.prepare(
      `INSERT INTO cash_payment_transactions (
        id, transaction_reference, idempotency_key,
        builder_id, builder_name, worker_id, worker_name, worker_phone_e164,
        site_id, site_name, amount_inr, payment_method, status, otp_id,
        initiated_at, scheduled_confirmation_at, response_deadline_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CASH', 'AWAITING_WORKER_CONFIRMATION', ?, ?, ?, ?, ?, ?)`,
    ).run(
      txId,
      txRef,
      cleanIdempotencyKey,
      params.builderId,
      params.builderName.slice(0, 100),
      params.workerId,
      params.workerName.slice(0, 100),
      workerPhoneE164,
      params.siteId,
      params.siteName.slice(0, 140),
      roundedAmount,
      otpRow.id,
      nowIso,
      scheduledIso,
      deadlineIso,
      nowIso,
      nowIso,
    );

    db.prepare(
      `INSERT INTO cash_payment_notifications (
        id, transaction_id, worker_id, recipient_phone_e164,
        notification_type, scheduled_at, sent_at, delivery_status,
        twilio_message_sid, retry_count, max_retries, next_retry_at, last_error,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'CASH_PAYMENT_CONFIRMATION_SMS', ?, NULL, 'SCHEDULED', NULL, 0, 3, NULL, NULL, ?, ?)`,
    ).run(notifId, txId, params.workerId, workerPhoneE164, scheduledIso, nowIso, nowIso);

    appendAuditLog({
      transactionId: txId,
      workerId: params.workerId,
      builderId: params.builderId,
      actorUid: params.builderId,
      actorRole: 'builder',
      eventType: 'OTP_VERIFICATION_SUCCEEDED',
      details: { otpId: otpRow.id, transactionReference: txRef },
      nowIso,
    });

    appendAuditLog({
      transactionId: txId,
      workerId: params.workerId,
      builderId: params.builderId,
      actorUid: params.builderId,
      actorRole: 'builder',
      eventType: 'PAYMENT_INITIATED',
      details: {
        transactionReference: txRef,
        siteId: params.siteId,
        siteName: params.siteName,
        amountInr: roundedAmount,
        paymentMethod: 'CASH',
        status: 'AWAITING_WORKER_CONFIRMATION',
      },
      nowIso,
    });

    appendAuditLog({
      transactionId: txId,
      workerId: params.workerId,
      builderId: params.builderId,
      actorUid: params.builderId,
      actorRole: 'system',
      eventType: 'SMS_SCHEDULED',
      details: {
        notificationId: notifId,
        maskedPhone: maskPhoneNumber(workerPhoneE164),
        scheduledAt: scheduledIso,
        delayMinutes,
      },
      nowIso,
    });

    const createdRow = db
      .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.id = ?`)
      .get(txId) as unknown as JoinedTransactionRow;

    db.exec('COMMIT');

    return {
      ok: true,
      idempotentReplay: false,
      message:
        'Cash payment initiated successfully. Final confirmation will be requested from the worker shortly.',
      transaction: mapJoinedRow(createdRow),
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    throw err;
  }
}

/**
 * PART 3 (Worker Stage 2 — Confirm Receipt): Worker confirms they actually received the cash.
 */
export function workerConfirmCashPayment(params: {
  transactionId: string;
  workerUid: string;
  nowMs?: number;
}):
  | { ok: true; transaction: CashPaymentTransactionDTO }
  | { ok: false; statusCode: number; codeError: string; error: string } {
  const db = getCashPaymentDb();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const tx = db
      .prepare(
        `SELECT id, transaction_reference, builder_id, worker_id, amount_inr, status
         FROM cash_payment_transactions
         WHERE id = ?`,
      )
      .get(params.transactionId) as
      | {
          id: string;
          transaction_reference: string;
          builder_id: string;
          worker_id: string;
          amount_inr: number;
          status: CashPaymentStatus;
        }
      | undefined;

    if (!tx) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 404,
        codeError: 'TRANSACTION_NOT_FOUND',
        error: 'Cash payment transaction was not found.',
      };
    }

    if (tx.worker_id !== params.workerUid) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 403,
        codeError: 'ACCESS_DENIED',
        error: 'Only the assigned worker can confirm receipt of this cash payment.',
      };
    }

    if (tx.status === 'CONFIRMED') {
      const existingRow = db
        .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.id = ?`)
        .get(tx.id) as unknown as JoinedTransactionRow;
      db.exec('COMMIT');
      return { ok: true, transaction: mapJoinedRow(existingRow) };
    }

    if (tx.status !== 'AWAITING_WORKER_CONFIRMATION') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 409,
        codeError: 'INVALID_STATUS_TRANSITION',
        error: `Transaction is currently ${tx.status} and cannot be marked confirmed.`,
      };
    }

    db.prepare(
      `UPDATE cash_payment_transactions
       SET status = 'CONFIRMED',
           worker_confirmed_at = ?,
           worker_response = 'RECEIVED',
           updated_at = ?
       WHERE id = ? AND status = 'AWAITING_WORKER_CONFIRMATION'`,
    ).run(nowIso, nowIso, tx.id);

    appendAuditLog({
      transactionId: tx.id,
      workerId: tx.worker_id,
      builderId: tx.builder_id,
      actorUid: params.workerUid,
      actorRole: 'worker',
      eventType: 'WORKER_CONFIRMED',
      details: {
        transactionReference: tx.transaction_reference,
        amountInr: tx.amount_inr,
        confirmedByWorkerId: params.workerUid,
        confirmedAt: nowIso,
      },
      nowIso,
    });

    const updatedRow = db
      .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.id = ?`)
      .get(tx.id) as unknown as JoinedTransactionRow;

    db.exec('COMMIT');
    return { ok: true, transaction: mapJoinedRow(updatedRow) };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

/**
 * PART 3 (Worker Stage 2 — Dispute Non-Receipt): Worker reports they did NOT receive the cash.
 * Creates an OPEN dispute record (never auto-resolved) and logs audit trail for builder/admin.
 */
export function workerDisputeCashPayment(params: {
  transactionId: string;
  workerUid: string;
  reason?: string;
  nowMs?: number;
}):
  | { ok: true; transaction: CashPaymentTransactionDTO; disputeId: string }
  | { ok: false; statusCode: number; codeError: string; error: string } {
  const db = getCashPaymentDb();
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cleanReason =
    (params.reason || '').trim().slice(0, 500) ||
    'Worker reported cash payment was not received during Stage 2 verification.';

  db.exec('BEGIN IMMEDIATE');
  try {
    const tx = db
      .prepare(
        `SELECT id, transaction_reference, builder_id, worker_id, worker_name, site_id, site_name, amount_inr, status
         FROM cash_payment_transactions
         WHERE id = ?`,
      )
      .get(params.transactionId) as
      | {
          id: string;
          transaction_reference: string;
          builder_id: string;
          worker_id: string;
          worker_name: string;
          site_id: string;
          site_name: string;
          amount_inr: number;
          status: CashPaymentStatus;
        }
      | undefined;

    if (!tx) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 404,
        codeError: 'TRANSACTION_NOT_FOUND',
        error: 'Cash payment transaction was not found.',
      };
    }

    if (tx.worker_id !== params.workerUid) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 403,
        codeError: 'ACCESS_DENIED',
        error: 'Only the assigned worker can dispute this cash payment.',
      };
    }

    if (tx.status !== 'AWAITING_WORKER_CONFIRMATION' && tx.status !== 'NO_RESPONSE') {
      db.exec('ROLLBACK');
      return {
        ok: false,
        statusCode: 409,
        codeError: 'INVALID_STATUS_TRANSITION',
        error: `Transaction is already ${tx.status} and cannot be disputed.`,
      };
    }

    const disputeId = makeId('cdisp');
    db.prepare(
      `INSERT INTO cash_payment_disputes (
        id, transaction_id, transaction_reference, builder_id, worker_id, worker_name,
        site_id, site_name, amount_inr, reason, status, resolution_note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', NULL, ?, ?)`,
    ).run(
      disputeId,
      tx.id,
      tx.transaction_reference,
      tx.builder_id,
      tx.worker_id,
      tx.worker_name,
      tx.site_id,
      tx.site_name,
      tx.amount_inr,
      cleanReason,
      nowIso,
      nowIso,
    );

    db.prepare(
      `UPDATE cash_payment_transactions
       SET status = 'DISPUTED',
           worker_response = 'NOT_RECEIVED',
           dispute_reason = ?,
           dispute_id = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(cleanReason, disputeId, nowIso, tx.id);

    appendAuditLog({
      transactionId: tx.id,
      workerId: tx.worker_id,
      builderId: tx.builder_id,
      actorUid: params.workerUid,
      actorRole: 'worker',
      eventType: 'WORKER_DISPUTED',
      details: {
        transactionReference: tx.transaction_reference,
        disputeId,
        amountInr: tx.amount_inr,
        reason: cleanReason,
        builderAdminAlerted: true,
      },
      nowIso,
    });

    const updatedRow = db
      .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.id = ?`)
      .get(tx.id) as unknown as JoinedTransactionRow;

    db.exec('COMMIT');
    return { ok: true, transaction: mapJoinedRow(updatedRow), disputeId };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

/**
 * PART 3 & PART 4: Processes all due scheduled Twilio SMS confirmation notifications
 * (with atomic claim to prevent duplicates + retry backoff on failure) AND transitions
 * unanswered transactions past response_deadline_at to NO_RESPONSE (never auto-confirming).
 */
export async function processDueCashPaymentJobs(params?: {
  nowMs?: number;
  smsAdapter?: CashSmsDeliveryAdapter;
}): Promise<{
  smsAttempted: number;
  smsSent: number;
  smsFailed: number;
  noResponseMarked: number;
}> {
  const db = getCashPaymentDb();
  const nowMs = params?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const smsFn = params?.smsAdapter || sendCashConfirmationSms;

  let smsAttempted = 0;
  let smsSent = 0;
  let smsFailed = 0;
  let noResponseMarked = 0;

  // 1. Find due notifications (SCHEDULED where scheduled_at <= now OR RETRY_PENDING where next_retry_at <= now)
  const dueRows = db
    .prepare(
      `SELECT
         n.id AS notif_id,
         n.transaction_id,
         n.worker_id,
         n.recipient_phone_e164,
         n.retry_count,
         n.max_retries,
         t.transaction_reference,
         t.builder_id,
         t.builder_name,
         t.site_name,
         t.amount_inr,
         t.status AS tx_status
       FROM cash_payment_notifications n
       INNER JOIN cash_payment_transactions t ON t.id = n.transaction_id
       WHERE (n.delivery_status = 'SCHEDULED' AND n.scheduled_at <= ?)
          OR (n.delivery_status = 'RETRY_PENDING' AND n.next_retry_at IS NOT NULL AND n.next_retry_at <= ?)
       ORDER BY n.scheduled_at ASC
       LIMIT 25`,
    )
    .all(nowIso, nowIso) as Array<{
    notif_id: string;
    transaction_id: string;
    worker_id: string;
    recipient_phone_e164: string;
    retry_count: number;
    max_retries: number;
    transaction_reference: string;
    builder_id: string;
    builder_name: string;
    site_name: string;
    amount_inr: number;
    tx_status: CashPaymentStatus;
  }>;

  for (const job of dueRows) {
    // Atomically claim notification so concurrent scheduler ticks can NEVER send duplicate SMS
    const claim = db
      .prepare(
        `UPDATE cash_payment_notifications
         SET delivery_status = 'SENDING', updated_at = ?
         WHERE id = ? AND delivery_status IN ('SCHEDULED', 'RETRY_PENDING')`,
      )
      .run(nowIso, job.notif_id);

    if (claim.changes !== 1) {
      continue;
    }

    smsAttempted += 1;
    const delivery = await smsFn({
      toPhoneE164: job.recipient_phone_e164,
      amountInr: job.amount_inr,
      builderName: job.builder_name,
      siteName: job.site_name,
      portalUrl: envConfig.appUrl || undefined,
    });

    const finishIso = new Date(params?.nowMs ?? Date.now()).toISOString();

    if (delivery.delivered) {
      smsSent += 1;
      db.prepare(
        `UPDATE cash_payment_notifications
         SET delivery_status = 'SENT',
             sent_at = ?,
             twilio_message_sid = ?,
             last_error = NULL,
             next_retry_at = NULL,
             updated_at = ?
         WHERE id = ?`,
      ).run(finishIso, delivery.providerMessageId || null, finishIso, job.notif_id);

      appendAuditLog({
        transactionId: job.transaction_id,
        workerId: job.worker_id,
        builderId: job.builder_id,
        actorUid: 'system_scheduler',
        actorRole: 'system',
        eventType: 'SMS_SENT',
        details: {
          notificationId: job.notif_id,
          transactionReference: job.transaction_reference,
          maskedPhone: maskPhoneNumber(job.recipient_phone_e164),
          twilioMessageSid: delivery.providerMessageId || null,
          channel: delivery.channel,
        },
        nowIso: finishIso,
      });
    } else {
      smsFailed += 1;
      const nextRetryCount = job.retry_count + 1;
      const exhausted = nextRetryCount >= job.max_retries;
      const nextStatus: CashNotificationStatus = exhausted ? 'FAILED' : 'RETRY_PENDING';
      const backoffMs = SMS_RETRY_BASE_MS * Math.pow(2, Math.max(0, nextRetryCount - 1));
      const nextRetryIso = exhausted ? null : new Date(nowMs + backoffMs).toISOString();
      const safeError = (delivery.error || 'SMS delivery failed.').slice(0, 240);

      db.prepare(
        `UPDATE cash_payment_notifications
         SET delivery_status = ?,
             retry_count = ?,
             next_retry_at = ?,
             last_error = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(nextStatus, nextRetryCount, nextRetryIso, safeError, finishIso, job.notif_id);

      appendAuditLog({
        transactionId: job.transaction_id,
        workerId: job.worker_id,
        builderId: job.builder_id,
        actorUid: 'system_scheduler',
        actorRole: 'system',
        eventType: 'SMS_DELIVERY_FAILED',
        details: {
          notificationId: job.notif_id,
          transactionReference: job.transaction_reference,
          maskedPhone: maskPhoneNumber(job.recipient_phone_e164),
          retryCount: nextRetryCount,
          maxRetries: job.max_retries,
          nextStatus,
          nextRetryAt: nextRetryIso,
          error: safeError,
        },
        nowIso: finishIso,
      });
    }
  }

  // 2. Transition unanswered AWAITING_WORKER_CONFIRMATION transactions past deadline to NO_RESPONSE
  const expiredTxs = db
    .prepare(
      `SELECT id, transaction_reference, builder_id, worker_id, amount_inr, response_deadline_at
       FROM cash_payment_transactions
       WHERE status = 'AWAITING_WORKER_CONFIRMATION' AND response_deadline_at <= ?
       LIMIT 50`,
    )
    .all(nowIso) as Array<{
    id: string;
    transaction_reference: string;
    builder_id: string;
    worker_id: string;
    amount_inr: number;
    response_deadline_at: string;
  }>;

  for (const tx of expiredTxs) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const upd = db
        .prepare(
          `UPDATE cash_payment_transactions
           SET status = 'NO_RESPONSE', updated_at = ?
           WHERE id = ? AND status = 'AWAITING_WORKER_CONFIRMATION'`,
        )
        .run(nowIso, tx.id);

      if (upd.changes === 1) {
        noResponseMarked += 1;
        appendAuditLog({
          transactionId: tx.id,
          workerId: tx.worker_id,
          builderId: tx.builder_id,
          actorUid: 'system_scheduler',
          actorRole: 'system',
          eventType: 'NO_RESPONSE_TRANSITION',
          details: {
            transactionReference: tx.transaction_reference,
            amountInr: tx.amount_inr,
            responseDeadlineAt: tx.response_deadline_at,
            builderAdminNotified: true,
          },
          nowIso,
        });
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  return { smsAttempted, smsSent, smsFailed, noResponseMarked };
}

export function listCashPaymentsForWorker(workerId: string): CashPaymentTransactionDTO[] {
  const db = getCashPaymentDb();
  const rows = db
    .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.worker_id = ? ORDER BY t.created_at DESC LIMIT 100`)
    .all(workerId) as unknown as JoinedTransactionRow[];
  return rows.map(mapJoinedRow);
}

export function listCashPaymentsForBuilder(builderId: string): CashPaymentTransactionDTO[] {
  const db = getCashPaymentDb();
  const rows = db
    .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.builder_id = ? ORDER BY t.created_at DESC LIMIT 100`)
    .all(builderId) as unknown as JoinedTransactionRow[];
  return rows.map(mapJoinedRow);
}

export function getCashPaymentByIdAuthorized(params: {
  transactionId: string;
  callerUid: string;
  isAdmin: boolean;
}):
  | { ok: true; transaction: CashPaymentTransactionDTO }
  | { ok: false; statusCode: number; codeError: string; error: string } {
  const db = getCashPaymentDb();
  const row = db
    .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.id = ?`)
    .get(params.transactionId) as JoinedTransactionRow | undefined;

  if (!row) {
    return {
      ok: false,
      statusCode: 404,
      codeError: 'TRANSACTION_NOT_FOUND',
      error: 'Cash payment transaction was not found.',
    };
  }

  if (
    !params.isAdmin &&
    row.builder_id !== params.callerUid &&
    row.worker_id !== params.callerUid
  ) {
    return {
      ok: false,
      statusCode: 403,
      codeError: 'ACCESS_DENIED',
      error: 'You are not authorized to view this cash payment transaction.',
    };
  }

  return { ok: true, transaction: mapJoinedRow(row) };
}

export function listAllCashPaymentsForAdmin(statusFilter?: string): {
  transactions: CashPaymentTransactionDTO[];
  summary: {
    total: number;
    awaitingConfirmation: number;
    confirmed: number;
    disputed: number;
    noResponse: number;
    totalAmountInr: number;
  };
} {
  const db = getCashPaymentDb();
  const validStatuses: CashPaymentStatus[] = [
    'AWAITING_WORKER_CONFIRMATION',
    'CONFIRMED',
    'DISPUTED',
    'NO_RESPONSE',
  ];
  const hasFilter =
    typeof statusFilter === 'string' && validStatuses.includes(statusFilter as CashPaymentStatus);

  const rows = (
    hasFilter
      ? db
          .prepare(`${SELECT_JOINED_TX_SQL} WHERE t.status = ? ORDER BY t.created_at DESC LIMIT 200`)
          .all(statusFilter)
      : db.prepare(`${SELECT_JOINED_TX_SQL} ORDER BY t.created_at DESC LIMIT 200`).all()
  ) as unknown as JoinedTransactionRow[];

  const counts = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'AWAITING_WORKER_CONFIRMATION' THEN 1 ELSE 0 END) AS awaiting,
         SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END) AS confirmed,
         SUM(CASE WHEN status = 'DISPUTED' THEN 1 ELSE 0 END) AS disputed,
         SUM(CASE WHEN status = 'NO_RESPONSE' THEN 1 ELSE 0 END) AS no_response,
         COALESCE(SUM(amount_inr), 0) AS total_amount
       FROM cash_payment_transactions`,
    )
    .get() as {
    total: number;
    awaiting: number | null;
    confirmed: number | null;
    disputed: number | null;
    no_response: number | null;
    total_amount: number | null;
  };

  return {
    transactions: rows.map(mapJoinedRow),
    summary: {
      total: Number(counts.total || 0),
      awaitingConfirmation: Number(counts.awaiting || 0),
      confirmed: Number(counts.confirmed || 0),
      disputed: Number(counts.disputed || 0),
      noResponse: Number(counts.no_response || 0),
      totalAmountInr: Number(counts.total_amount || 0),
    },
  };
}

export function listCashAuditLogsForAdmin(transactionId?: string): CashPaymentAuditLogDTO[] {
  const db = getCashPaymentDb();
  const rows = (
    transactionId
      ? db
          .prepare(
            `SELECT id, transaction_id, worker_id, builder_id, actor_uid, actor_role, event_type, details_json, created_at
             FROM cash_payment_audit_logs
             WHERE transaction_id = ?
             ORDER BY created_at DESC
             LIMIT 100`,
          )
          .all(transactionId)
      : db
          .prepare(
            `SELECT id, transaction_id, worker_id, builder_id, actor_uid, actor_role, event_type, details_json, created_at
             FROM cash_payment_audit_logs
             ORDER BY created_at DESC
             LIMIT 150`,
          )
          .all()
  ) as Array<{
    id: string;
    transaction_id: string | null;
    worker_id: string | null;
    builder_id: string | null;
    actor_uid: string;
    actor_role: string;
    event_type: string;
    details_json: string;
    created_at: string;
  }>;

  return rows.map((r) => {
    let details: Record<string, unknown> = {};
    try {
      details = JSON.parse(r.details_json) as Record<string, unknown>;
    } catch {
      details = {};
    }
    return {
      id: r.id,
      transactionId: r.transaction_id,
      workerId: r.worker_id,
      builderId: r.builder_id,
      actorUid: r.actor_uid,
      actorRole: r.actor_role,
      eventType: r.event_type,
      details,
      createdAt: r.created_at,
    };
  });
}

export function adminUpdateCashDisputeStatus(params: {
  disputeId: string;
  status: CashDisputeStatus;
  resolutionNote?: string;
  adminUid: string;
}):
  | { ok: true; disputeId: string; status: CashDisputeStatus }
  | { ok: false; statusCode: number; error: string } {
  const db = getCashPaymentDb();
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT id, transaction_id, worker_id, builder_id, status FROM cash_payment_disputes WHERE id = ?`,
    )
    .get(params.disputeId) as
    | { id: string; transaction_id: string; worker_id: string; builder_id: string; status: string }
    | undefined;

  if (!row) {
    return { ok: false, statusCode: 404, error: 'Cash payment dispute was not found.' };
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE cash_payment_disputes
       SET status = ?, resolution_note = ?, updated_at = ?
       WHERE id = ?`,
    ).run(params.status, (params.resolutionNote || '').trim().slice(0, 500) || null, nowIso, row.id);

    appendAuditLog({
      transactionId: row.transaction_id,
      workerId: row.worker_id,
      builderId: row.builder_id,
      actorUid: params.adminUid,
      actorRole: 'admin',
      eventType: 'ADMIN_DISPUTE_UPDATED',
      details: {
        disputeId: row.id,
        previousStatus: row.status,
        newStatus: params.status,
        resolutionNote: (params.resolutionNote || '').trim().slice(0, 500),
      },
      nowIso,
    });
    db.exec('COMMIT');
    return { ok: true, disputeId: row.id, status: params.status };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerRunning = false;

export function startCashPaymentScheduler(intervalMs: number = 15_000): void {
  if (schedulerTimer) return;
  openCashPaymentDb();
  schedulerTimer = setInterval(async () => {
    if (schedulerRunning) return;
    schedulerRunning = true;
    try {
      await processDueCashPaymentJobs();
    } catch (err) {
      console.error(
        '[CashPaymentScheduler] Error processing scheduled SMS/deadlines:',
        err instanceof Error ? err.message : 'Unknown error',
      );
    } finally {
      schedulerRunning = false;
    }
  }, intervalMs);
  schedulerTimer.unref?.();
}

export function stopCashPaymentScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

export function _resetCashPaymentServiceForTests(dbPath: string = ':memory:'): void {
  verifyRateBuckets.clear();
  openCashPaymentDb(dbPath);
  const db = getCashPaymentDb();
  db.exec(`
    DELETE FROM cash_payment_audit_logs;
    DELETE FROM cash_payment_disputes;
    DELETE FROM cash_payment_notifications;
    DELETE FROM cash_payment_transactions;
    DELETE FROM worker_cash_otps;
  `);
}
