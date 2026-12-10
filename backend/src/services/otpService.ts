import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AuthoritativeAttendanceDoc } from './firestoreRest.ts';
import {
  maskPhoneNumber,
  normalizePhoneE164,
  sendOtpViaSms,
  type OtpDeliveryAdapter,
} from './smsService.ts';

export interface StoredOtpRecord {
  id: string;
  purpose: 'work_confirmation' | 'identity_verification';
  hash: string;
  salt: string;
  subjectId: string; // workerId
  workerName: string;
  referenceId: string; // workEventId (attendanceId) or document key
  assignmentId: string;
  projectId: string;
  projectName: string;
  builderId: string;
  contractorId: string;
  dateKey: string;
  shiftType: 'Full Day' | 'Half Day' | 'Overtime';
  dailyWageInr: number;
  issuedByUid: string;
  maskedDestination: string;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  used: boolean;
  usedAt: number | null;
  superseded: boolean;
}

export interface AgnesOtpVerificationEvent {
  eventId: string;
  otpId: string;
  workEventId: string;
  assignmentId: string;
  projectId: string;
  projectName: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  workerName: string;
  dateKey: string;
  shiftType: 'Full Day' | 'Half Day' | 'Overtime';
  verifiedByUid: string;
  attestationHash: string;
  verifiedAt: string;
}

interface PersistedOtpState {
  otps: Record<string, StoredOtpRecord>;
  verifiedAttendanceKeys: Record<
    string,
    {
      workEventId: string;
      attestationHash: string;
      verifiedAt: string;
      verifiedByUid: string;
    }
  >;
  agnesEvents: AgnesOtpVerificationEvent[];
}

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_ATTEMPTS = 5;
const GENERATE_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_GENERATIONS_PER_WINDOW = 5;
const VERIFY_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_VERIFY_ATTEMPTS_PER_WINDOW = 15;
const MAX_AGNES_EVENTS = 100;

// Ephemeral signing key per server boot (or process.env.OTP_ATTESTATION_SECRET if configured)
const ATTESTATION_SECRET =
  process.env.OTP_ATTESTATION_SECRET || crypto.randomBytes(32).toString('hex');

const STATE_FILE =
  process.env.OTP_STATE_FILE || path.join(os.tmpdir(), 'bhritak-bandhu-otp-state.json');

const otpStore = new Map<string, StoredOtpRecord>();
const verifiedAttendanceKeys = new Map<
  string,
  { workEventId: string; attestationHash: string; verifiedAt: string; verifiedByUid: string }
>();
const agnesVerificationEvents: AgnesOtpVerificationEvent[] = [];

// Sliding-window rate limit buckets (no resend cooldown)
const generationRateBuckets = new Map<string, number[]>();
const verificationRateBuckets = new Map<string, number[]>();

function loadPersistedState(): void {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedOtpState>;
    if (parsed.otps && typeof parsed.otps === 'object') {
      for (const [id, rec] of Object.entries(parsed.otps)) {
        if (rec && typeof rec.id === 'string' && typeof rec.hash === 'string') {
          otpStore.set(id, rec);
        }
      }
    }
    if (parsed.verifiedAttendanceKeys && typeof parsed.verifiedAttendanceKeys === 'object') {
      for (const [key, val] of Object.entries(parsed.verifiedAttendanceKeys)) {
        if (val && typeof val.attestationHash === 'string') {
          verifiedAttendanceKeys.set(key, val);
        }
      }
    }
    if (Array.isArray(parsed.agnesEvents)) {
      agnesVerificationEvents.splice(
        0,
        agnesVerificationEvents.length,
        ...parsed.agnesEvents.slice(0, MAX_AGNES_EVENTS),
      );
    }
  } catch {
    // Ignore corrupted/missing cache file and start clean
  }
}

function persistState(): void {
  try {
    const state: PersistedOtpState = {
      otps: Object.fromEntries(otpStore.entries()),
      verifiedAttendanceKeys: Object.fromEntries(verifiedAttendanceKeys.entries()),
      agnesEvents: agnesVerificationEvents.slice(0, MAX_AGNES_EVENTS),
    };
    const tmpFile = `${STATE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmpFile, STATE_FILE);
  } catch {
    // Non-fatal in read-only filesystems; in-memory Map remains authoritative
  }
}

loadPersistedState();

function hashOtpCode(code: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(code).digest('hex');
}

function makeAttendanceDedupKey(assignmentId: string, dateKey: string, workEventId: string): string {
  if (assignmentId && dateKey) {
    return `asgn:${assignmentId}:${dateKey}`;
  }
  return `evt:${workEventId}`;
}

function checkRateLimit(
  buckets: Map<string, number[]>,
  key: string,
  maxRequests: number,
  windowMs: number,
  now: number,
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const existing = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, existing);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  existing.push(now);
  buckets.set(key, existing);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.length),
    retryAfterSeconds: 0,
  };
}

function pruneStaleOtps(now: number): void {
  // Retain used/expired OTP metadata briefly so explicit reuse/expiry errors remain accurate
  const RETENTION_GRACE_MS = 30 * 60 * 1000;
  let mutated = false;
  for (const [id, record] of otpStore.entries()) {
    const referenceTs = record.usedAt || record.expiresAt;
    if (now - referenceTs > RETENTION_GRACE_MS) {
      otpStore.delete(id);
      mutated = true;
    }
  }
  if (mutated) persistState();
}

export interface GenerateAttendanceOtpInput {
  workEventId: string;
  workerId: string;
  assignmentId: string;
  projectId: string;
  dateKey: string;
  recipientPhone: string;
  workerName?: string;
  projectName?: string;
  builderId?: string;
  contractorId?: string;
  shiftType?: 'Full Day' | 'Half Day' | 'Overtime';
  dailyWageInr?: number;
  issuedByUid: string;
  authoritativeAttendance?: AuthoritativeAttendanceDoc;
  ttlMs?: number; // internal test hook only
  nowMs?: number; // internal test hook only
  deliveryAdapter?: OtpDeliveryAdapter; // internal test hook only
}

/**
 * Generates a 6-digit attendance confirmation OTP bound strictly to the intended
 * worker, assignment, project/site, attendance event, and date.
 * Delivers strictly out-of-band; NEVER returns the OTP code in the response or logs it.
 */
export async function generateWorkConfirmationOtp(params: GenerateAttendanceOtpInput) {
  const now = params.nowMs ?? Date.now();
  pruneStaleOtps(now);

  // Enforce strict mandatory binding fields
  if (
    !params.workEventId ||
    !params.workerId ||
    !params.assignmentId ||
    !params.projectId ||
    !/^\d{4}-\d{2}-\d{2}$/.test(params.dateKey)
  ) {
    return {
      ok: false as const,
      statusCode: 400,
      codeError: 'INVALID_BINDING',
      error:
        'Attendance OTP requires valid attendance event, worker, assignment, project, and YYYY-MM-DD date bindings.',
    };
  }

  // If authoritative Firestore attendance record is provided, enforce exact binding & lock checks
  if (params.authoritativeAttendance) {
    const authDoc = params.authoritativeAttendance;
    if (authDoc.locked || authDoc.status === 'Verified' || authDoc.otpVerified) {
      return {
        ok: false as const,
        statusCode: 409,
        codeError: 'DUPLICATE_ATTENDANCE',
        error: 'This attendance shift is already finalized or OTP-verified.',
      };
    }

    if (
      authDoc.workerId !== params.workerId ||
      authDoc.assignmentId !== params.assignmentId ||
      authDoc.projectId !== params.projectId ||
      authDoc.dateKey !== params.dateKey
    ) {
      return {
        ok: false as const,
        statusCode: 400,
        codeError: 'BINDING_MISMATCH',
        error: 'Submitted attendance binding fields do not match the authoritative site record.',
      };
    }

    const allowedIssuers = new Set(
      [authDoc.contractorId, authDoc.builderId, authDoc.workerId].filter(Boolean),
    );
    if (!allowedIssuers.has(params.issuedByUid)) {
      return {
        ok: false as const,
        statusCode: 403,
        codeError: 'FORBIDDEN',
        error: 'You are not authorized to issue an attendance OTP for this shift.',
      };
    }
  }

  const normalizedPhone = normalizePhoneE164(params.recipientPhone || '');
  if (!normalizedPhone) {
    return {
      ok: false as const,
      statusCode: 400,
      codeError: 'MISSING_WORKER_PHONE',
      error:
        'A valid worker mobile number (E.164 format, e.g. +919876543210) is required for out-of-band attendance OTP delivery.',
    };
  }

  const dedupKey = makeAttendanceDedupKey(params.assignmentId, params.dateKey, params.workEventId);

  // Prevent duplicate OTP issuance for an already-verified attendance shift
  if (verifiedAttendanceKeys.has(dedupKey)) {
    return {
      ok: false as const,
      statusCode: 409,
      codeError: 'DUPLICATE_ATTENDANCE',
      error: `Attendance for this assignment on ${params.dateKey} is already OTP-verified. Duplicate confirmation blocked.`,
    };
  }

  // Sliding-window rate limit per initiator + target (no resend cooldown between requests)
  const rateKey = `${params.issuedByUid}:${params.assignmentId}:${params.dateKey}`;
  const rate = checkRateLimit(
    generationRateBuckets,
    rateKey,
    MAX_GENERATIONS_PER_WINDOW,
    GENERATE_RATE_WINDOW_MS,
    now,
  );
  if (!rate.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: rate.retryAfterSeconds,
      error: `Too many OTP requests for this shift. Please wait ${rate.retryAfterSeconds}s before requesting another code.`,
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const id = `otp_${crypto.randomBytes(10).toString('hex')}`;
  const effectiveTtl =
    typeof params.ttlMs === 'number' && params.ttlMs > 0 ? params.ttlMs : OTP_TTL_MS;
  const expiresAt = now + effectiveTtl;

  // Dispatch strictly out-of-band (never returned in HTTP response or logs)
  const deliveryFn = params.deliveryAdapter || sendOtpViaSms;
  const delivery = await deliveryFn({
    toPhoneE164: normalizedPhone,
    purpose: 'attendance',
    code,
    expiresMinutes: Math.max(1, Math.round(effectiveTtl / 60000)),
    contextLabel: params.projectName || params.projectId,
  });

  if (!delivery.delivered) {
    return {
      ok: false as const,
      statusCode: 503,
      codeError:
        delivery.channel === 'unconfigured'
          ? 'SMS_PROVIDER_NOT_CONFIGURED'
          : 'SMS_DELIVERY_FAILED',
      error:
        delivery.error ||
        'Attendance OTP could not be delivered via SMS. No verification code was issued.',
    };
  }

  // Invalidate any previous active OTPs for the same workEventId or (assignmentId + dateKey)
  let supersededCount = 0;
  for (const existing of otpStore.values()) {
    if (
      existing.purpose === 'work_confirmation' &&
      !existing.used &&
      !existing.superseded &&
      (existing.referenceId === params.workEventId ||
        (existing.assignmentId === params.assignmentId && existing.dateKey === params.dateKey))
    ) {
      existing.superseded = true;
      supersededCount += 1;
    }
  }

  const maskedDestination = maskPhoneNumber(normalizedPhone);
  const record: StoredOtpRecord = {
    id,
    purpose: 'work_confirmation',
    hash: hashOtpCode(code, salt),
    salt,
    subjectId: params.workerId,
    workerName: (params.workerName || 'Assigned Worker').slice(0, 100),
    referenceId: params.workEventId,
    assignmentId: params.assignmentId,
    projectId: params.projectId,
    projectName: (params.projectName || 'Construction Site').slice(0, 140),
    builderId: params.builderId || '',
    contractorId: params.contractorId || params.issuedByUid,
    dateKey: params.dateKey,
    shiftType: params.shiftType || 'Full Day',
    dailyWageInr: Math.max(0, Math.min(50000, Math.round(params.dailyWageInr || 0))),
    issuedByUid: params.issuedByUid,
    maskedDestination,
    createdAt: now,
    expiresAt,
    attempts: 0,
    used: false,
    usedAt: null,
    superseded: false,
  };

  otpStore.set(id, record);
  persistState();

  return {
    ok: true as const,
    otpId: id,
    workEventId: record.referenceId,
    assignmentId: record.assignmentId,
    projectId: record.projectId,
    projectName: record.projectName,
    workerId: record.subjectId,
    workerName: record.workerName,
    dateKey: record.dateKey,
    shiftType: record.shiftType,
    maskedDestination,
    deliveryChannel: delivery.channel,
    delivered: true as const,
    expiresAt: new Date(expiresAt).toISOString(),
    ttlSeconds: Math.round(effectiveTtl / 1000),
    resendAfterSeconds: 0,
    supersededCount,
    remainingGenerations: rate.remaining,
  };
}

export function listPendingAttendanceOtpsForUser(uid: string) {
  const now = Date.now();
  pruneStaleOtps(now);
  const results: Array<{
    otpId: string;
    workEventId: string;
    assignmentId: string;
    projectId: string;
    projectName: string;
    builderId: string;
    contractorId: string;
    workerId: string;
    workerName: string;
    dateKey: string;
    shiftType: 'Full Day' | 'Half Day' | 'Overtime';
    dailyWageInr: number;
    maskedDestination: string;
    createdAt: string;
    expiresAt: string;
    remainingAttempts: number;
  }> = [];

  for (const record of otpStore.values()) {
    if (
      record.purpose === 'work_confirmation' &&
      !record.used &&
      !record.superseded &&
      record.expiresAt > now &&
      record.attempts < MAX_ATTEMPTS &&
      (record.subjectId === uid || record.contractorId === uid || record.issuedByUid === uid)
    ) {
      results.push({
        otpId: record.id,
        workEventId: record.referenceId,
        assignmentId: record.assignmentId,
        projectId: record.projectId,
        projectName: record.projectName,
        builderId: record.builderId,
        contractorId: record.contractorId,
        workerId: record.subjectId,
        workerName: record.workerName,
        dateKey: record.dateKey,
        shiftType: record.shiftType,
        dailyWageInr: record.dailyWageInr,
        maskedDestination: record.maskedDestination,
        createdAt: new Date(record.createdAt).toISOString(),
        expiresAt: new Date(record.expiresAt).toISOString(),
        remainingAttempts: Math.max(0, MAX_ATTEMPTS - record.attempts),
      });
    }
  }

  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function verifyWorkConfirmationOtp(params: {
  otpId?: string;
  code: string;
  workEventId: string;
  assignmentId: string;
  projectId: string;
  verifierUid: string;
  authoritativeAttendance?: AuthoritativeAttendanceDoc;
  nowMs?: number;
}) {
  const now = params.nowMs ?? Date.now();
  pruneStaleOtps(now);

  const rate = checkRateLimit(
    verificationRateBuckets,
    params.verifierUid,
    MAX_VERIFY_ATTEMPTS_PER_WINDOW,
    VERIFY_RATE_WINDOW_MS,
    now,
  );
  if (!rate.allowed) {
    return {
      verified: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: rate.retryAfterSeconds,
      error: `Too many OTP verification attempts. Please wait ${rate.retryAfterSeconds}s and try again.`,
    };
  }

  if (!params.workEventId || !params.assignmentId || !params.projectId) {
    return {
      verified: false as const,
      statusCode: 400,
      codeError: 'INVALID_BINDING',
      error: 'Attendance event, assignment, and site identifiers are required to confirm OTP.',
    };
  }

  // Locate target OTP either by explicit otpId OR latest challenge matching workEventId + assignmentId + projectId
  let record: StoredOtpRecord | undefined;
  if (params.otpId && params.otpId.trim()) {
    record = otpStore.get(params.otpId.trim());
  } else {
    const candidates = Array.from(otpStore.values())
      .filter(
        (r) =>
          r.purpose === 'work_confirmation' &&
          !r.superseded &&
          r.referenceId === params.workEventId &&
          r.assignmentId === params.assignmentId &&
          r.projectId === params.projectId,
      )
      .sort((a, b) => b.createdAt - a.createdAt);
    record = candidates[0];
  }

  if (!record || record.purpose !== 'work_confirmation') {
    return {
      verified: false as const,
      statusCode: 404,
      codeError: 'OTP_NOT_FOUND',
      error: 'No active attendance OTP was found for this shift. Request a fresh confirmation code.',
    };
  }

  // STRICT WORKER-ONLY AUTHORIZATION: Only the assigned authenticated worker may confirm their attendance OTP.
  if (record.subjectId !== params.verifierUid) {
    return {
      verified: false as const,
      statusCode: 403,
      codeError: 'FORBIDDEN',
      error: 'Only the assigned worker can verify and confirm this attendance OTP.',
    };
  }

  // Strict multi-field binding verification
  if (
    record.referenceId !== params.workEventId ||
    record.assignmentId !== params.assignmentId ||
    record.projectId !== params.projectId
  ) {
    return {
      verified: false as const,
      statusCode: 400,
      codeError: 'BINDING_MISMATCH',
      error: 'This OTP is not bound to the selected site, assignment, and attendance shift.',
    };
  }

  // If authoritative Firestore record was fetched server-side, cross-verify worker identity & immutability
  if (params.authoritativeAttendance) {
    const authDoc = params.authoritativeAttendance;
    if (authDoc.workerId !== params.verifierUid) {
      return {
        verified: false as const,
        statusCode: 403,
        codeError: 'FORBIDDEN',
        error: 'Authenticated user does not match the worker on this attendance record.',
      };
    }
    if (
      authDoc.assignmentId !== record.assignmentId ||
      authDoc.projectId !== record.projectId ||
      authDoc.dateKey !== record.dateKey
    ) {
      return {
        verified: false as const,
        statusCode: 400,
        codeError: 'BINDING_MISMATCH',
        error: 'Attendance record metadata does not match this OTP challenge.',
      };
    }
    if (authDoc.locked || authDoc.status === 'Verified' || authDoc.otpVerified) {
      return {
        verified: false as const,
        statusCode: 409,
        codeError: 'DUPLICATE_ATTENDANCE',
        error: 'This attendance shift is already verified or locked and cannot be modified.',
      };
    }
  }

  if (record.superseded) {
    return {
      verified: false as const,
      statusCode: 410,
      codeError: 'OTP_SUPERSEDED',
      error: 'This OTP was replaced by a newer confirmation code. Use the latest 6-digit code.',
    };
  }

  if (record.used) {
    return {
      verified: false as const,
      statusCode: 409,
      codeError: 'OTP_ALREADY_USED',
      error: 'This OTP has already been used and cannot be reused.',
    };
  }

  if (record.expiresAt <= now) {
    return {
      verified: false as const,
      statusCode: 410,
      codeError: 'OTP_EXPIRED',
      error: 'This 6-digit OTP has expired. Request a fresh attendance confirmation code.',
    };
  }

  const dedupKey = makeAttendanceDedupKey(record.assignmentId, record.dateKey, record.referenceId);
  if (verifiedAttendanceKeys.has(dedupKey)) {
    record.used = true;
    record.usedAt = now;
    persistState();
    return {
      verified: false as const,
      statusCode: 409,
      codeError: 'DUPLICATE_ATTENDANCE',
      error: `Attendance for ${record.dateKey} is already OTP-verified. Duplicate confirmation rejected.`,
    };
  }

  if (record.attempts >= MAX_ATTEMPTS) {
    return {
      verified: false as const,
      statusCode: 429,
      codeError: 'MAX_ATTEMPTS_EXCEEDED',
      error: 'Maximum incorrect attempts exceeded. This OTP is locked—request a new 6-digit code.',
    };
  }

  record.attempts += 1;

  const cleanCode = params.code.trim();
  const submittedHash = Buffer.from(hashOtpCode(cleanCode, record.salt), 'utf-8');
  const expectedHash = Buffer.from(record.hash, 'utf-8');

  const isMatch =
    /^\d{6}$/.test(cleanCode) &&
    submittedHash.length === expectedHash.length &&
    crypto.timingSafeEqual(submittedHash, expectedHash);

  if (!isMatch) {
    persistState();
    const remaining = Math.max(0, MAX_ATTEMPTS - record.attempts);
    return {
      verified: false as const,
      statusCode: remaining === 0 ? 429 : 400,
      codeError: remaining === 0 ? 'MAX_ATTEMPTS_EXCEEDED' : 'INVALID_OTP',
      remainingAttempts: remaining,
      error:
        remaining > 0
          ? `Incorrect 6-digit OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Incorrect 6-digit OTP. Maximum attempts reached—request a new confirmation code.',
    };
  }

  // Atomically mark used and record deduplication lock
  const verifiedAt = new Date(now).toISOString();
  record.used = true;
  record.usedAt = now;

  // Structured 54-char attestation token matching firestore.rules ^bbatt_[a-f0-9]{48}$
  const attestationHash = `bbatt_${crypto
    .createHmac('sha256', ATTESTATION_SECRET)
    .update(
      `${record.id}:${record.referenceId}:${record.assignmentId}:${record.projectId}:${record.subjectId}:${record.dateKey}:${params.verifierUid}:${verifiedAt}`,
    )
    .digest('hex')
    .slice(0, 48)}`;

  verifiedAttendanceKeys.set(dedupKey, {
    workEventId: record.referenceId,
    attestationHash,
    verifiedAt,
    verifiedByUid: params.verifierUid,
  });

  // Dispatch structured verification event to Agnes Hybrid Moderator ledger
  const agnesEvent: AgnesOtpVerificationEvent = {
    eventId: `agotp_${crypto.randomBytes(6).toString('hex')}`,
    otpId: record.id,
    workEventId: record.referenceId,
    assignmentId: record.assignmentId,
    projectId: record.projectId,
    projectName: record.projectName,
    builderId: record.builderId,
    contractorId: record.contractorId,
    workerId: record.subjectId,
    workerName: record.workerName,
    dateKey: record.dateKey,
    shiftType: record.shiftType,
    verifiedByUid: params.verifierUid,
    attestationHash,
    verifiedAt,
  };
  agnesVerificationEvents.unshift(agnesEvent);
  if (agnesVerificationEvents.length > MAX_AGNES_EVENTS) {
    agnesVerificationEvents.length = MAX_AGNES_EVENTS;
  }

  persistState();

  return {
    verified: true as const,
    verifiedAt,
    attestationHash,
    workEventId: record.referenceId,
    assignmentId: record.assignmentId,
    projectId: record.projectId,
    projectName: record.projectName,
    builderId: record.builderId,
    contractorId: record.contractorId,
    workerId: record.subjectId,
    workerName: record.workerName,
    dateKey: record.dateKey,
    shiftType: record.shiftType,
    dailyWageInr: record.dailyWageInr,
    agnesEvent,
  };
}

export function listAgnesOtpVerificationEventsForUser(uid: string): AgnesOtpVerificationEvent[] {
  return agnesVerificationEvents.filter(
    (e) =>
      e.workerId === uid ||
      e.contractorId === uid ||
      e.builderId === uid ||
      e.verifiedByUid === uid,
  );
}

// --- Identity Verification Workflow (Never exposes OTP codes in HTTP responses or logs) ---
export async function initiateIdentityVerificationOtp(params: {
  workerId: string;
  documentType: string;
  maskedLast4: string;
  recipientPhone?: string;
  ttlMs?: number;
  nowMs?: number;
  deliveryAdapter?: OtpDeliveryAdapter;
}) {
  const now = params.nowMs ?? Date.now();
  pruneStaleOtps(now);

  const normalizedPhone = normalizePhoneE164(params.recipientPhone || '');
  if (!normalizedPhone) {
    return {
      ok: true as const,
      devMockMode: false as const,
      providerConfigured: false as const,
      message:
        'Authorized eKYC / DigiLocker verification provider credentials (or a verified phone + SMS provider) are required. Your masked last-4 reference will be logged for human review.',
    };
  }

  const rate = checkRateLimit(
    generationRateBuckets,
    `idver:${params.workerId}`,
    MAX_GENERATIONS_PER_WINDOW,
    GENERATE_RATE_WINDOW_MS,
    now,
  );
  if (!rate.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      retryAfterSeconds: rate.retryAfterSeconds,
      error: `Too many verification OTP requests. Wait ${rate.retryAfterSeconds}s before retrying.`,
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const sessionId = `votp_${crypto.randomBytes(10).toString('hex')}`;
  const effectiveTtl =
    typeof params.ttlMs === 'number' && params.ttlMs > 0 ? params.ttlMs : OTP_TTL_MS;
  const expiresAt = now + effectiveTtl;

  const deliveryFn = params.deliveryAdapter || sendOtpViaSms;
  const delivery = await deliveryFn({
    toPhoneE164: normalizedPhone,
    purpose: 'login',
    code,
    expiresMinutes: Math.max(1, Math.round(effectiveTtl / 60000)),
  });

  if (!delivery.delivered) {
    return {
      ok: true as const,
      devMockMode: false as const,
      providerConfigured: false as const,
      message:
        'Authorized eKYC / SMS verification provider is not configured. Your masked document request will be saved as Pending for authorized review.',
    };
  }

  // Invalidate prior identity verification OTPs for this worker
  for (const existing of otpStore.values()) {
    if (
      existing.purpose === 'identity_verification' &&
      existing.subjectId === params.workerId &&
      !existing.used &&
      !existing.superseded
    ) {
      existing.superseded = true;
    }
  }

  otpStore.set(sessionId, {
    id: sessionId,
    purpose: 'identity_verification',
    hash: hashOtpCode(code, salt),
    salt,
    subjectId: params.workerId,
    workerName: '',
    referenceId: `${params.documentType}:${params.maskedLast4}`,
    assignmentId: '',
    projectId: '',
    projectName: '',
    builderId: '',
    contractorId: '',
    dateKey: new Date(now).toISOString().slice(0, 10),
    shiftType: 'Full Day',
    dailyWageInr: 0,
    issuedByUid: params.workerId,
    maskedDestination: maskPhoneNumber(normalizedPhone),
    createdAt: now,
    expiresAt,
    attempts: 0,
    used: false,
    usedAt: null,
    superseded: false,
  });
  persistState();

  return {
    ok: true as const,
    devMockMode: false as const,
    providerConfigured: true as const,
    sessionId,
    maskedDestination: maskPhoneNumber(normalizedPhone),
    expiresAt: new Date(expiresAt).toISOString(),
    ttlSeconds: Math.round(effectiveTtl / 1000),
    notice:
      'Verification OTP sent to your registered phone via SMS. Raw identity credentials and OTPs are never stored in Firestore.',
  };
}

export function confirmIdentityVerificationOtp(params: {
  sessionId: string;
  code: string;
  workerId: string;
  nowMs?: number;
}) {
  const now = params.nowMs ?? Date.now();
  pruneStaleOtps(now);

  const rate = checkRateLimit(
    verificationRateBuckets,
    `idver:${params.workerId}`,
    MAX_VERIFY_ATTEMPTS_PER_WINDOW,
    VERIFY_RATE_WINDOW_MS,
    now,
  );
  if (!rate.allowed) {
    return {
      verified: false as const,
      statusCode: 429,
      error: `Too many verification attempts. Wait ${rate.retryAfterSeconds}s.`,
    };
  }

  const record = otpStore.get(params.sessionId);

  if (!record || record.purpose !== 'identity_verification') {
    return {
      verified: false as const,
      statusCode: 404,
      error: 'Verification session expired or invalid.',
    };
  }
  if (record.subjectId !== params.workerId) {
    return {
      verified: false as const,
      statusCode: 403,
      error: 'Verification session does not belong to this worker.',
    };
  }
  if (record.superseded) {
    return {
      verified: false as const,
      statusCode: 410,
      error: 'A newer verification OTP was issued. Enter the latest code.',
    };
  }
  if (record.used) {
    return {
      verified: false as const,
      statusCode: 409,
      error: 'Verification OTP has already been used.',
    };
  }
  if (record.expiresAt <= now) {
    return { verified: false as const, statusCode: 410, error: 'Verification OTP has expired.' };
  }
  if (record.attempts >= MAX_ATTEMPTS) {
    return {
      verified: false as const,
      statusCode: 429,
      error: 'Too many invalid attempts. Restart verification.',
    };
  }

  record.attempts += 1;
  const cleanCode = params.code.trim();
  const submittedHash = Buffer.from(hashOtpCode(cleanCode, record.salt), 'utf-8');
  const expectedHash = Buffer.from(record.hash, 'utf-8');
  const matches =
    /^\d{6}$/.test(cleanCode) &&
    submittedHash.length === expectedHash.length &&
    crypto.timingSafeEqual(submittedHash, expectedHash);

  if (!matches) {
    persistState();
    const remaining = Math.max(0, MAX_ATTEMPTS - record.attempts);
    return {
      verified: false as const,
      statusCode: remaining === 0 ? 429 : 400,
      error:
        remaining > 0
          ? `Incorrect verification OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many invalid attempts. Restart verification.',
    };
  }

  record.used = true;
  record.usedAt = now;
  persistState();

  return {
    verified: true as const,
    devMockMode: false as const,
    recommendedStatus: 'Under Review' as const,
    verifiedAt: new Date(now).toISOString(),
    note: 'Verification OTP confirmed via SMS. Awaiting authorized human review before final Verified status.',
  };
}

export function _resetOtpServiceForTests(): void {
  otpStore.clear();
  verifiedAttendanceKeys.clear();
  agnesVerificationEvents.length = 0;
  generationRateBuckets.clear();
  verificationRateBuckets.clear();
  try {
    if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE);
  } catch {
    // ignore
  }
}
