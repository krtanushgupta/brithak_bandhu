import crypto from 'node:crypto';
import { envConfig } from '../config/env.ts';
import {
  maskPhoneNumber,
  normalizePhoneE164,
  sendOtpViaSms,
  type OtpDeliveryAdapter,
} from './smsService.ts';

export type PhoneAuthMode = 'twilio_demo_fixed_otp' | 'twilio_sms_otp';

export interface LoginOtpChallengeRecord {
  sessionId: string;
  phoneE164: string;
  phoneHash: string;
  maskedPhone: string;
  hash: string;
  salt: string;
  authMode: PhoneAuthMode;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  used: boolean;
  usedAt: number | null;
  superseded: boolean;
}

export interface SignedPhoneSessionPayload {
  sub: string;
  phone: string;
  maskedPhone: string;
  displayName: string;
  authMode: PhoneAuthMode;
  iat: number;
  exp: number;
}

export interface DemoOtpPolicyOverride {
  nodeEnv?: string;
  enabled?: boolean;
  demoPhoneNumber?: string;
  demoPhoneOtp?: string;
}

export const LOGIN_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const LOGIN_OTP_MAX_ATTEMPTS = 5;
export const LOGIN_OTP_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const LOGIN_OTP_MAX_SENDS_PER_WINDOW = 5;
export const LOGIN_OTP_MAX_VERIFIES_PER_WINDOW = 10;
export const PHONE_SESSION_TTL_SEC = 24 * 60 * 60; // 24 hours

// Ephemeral HMAC key for hashing phone keys & signing login proofs
const LOGIN_OTP_SECRET =
  process.env.OTP_ATTESTATION_SECRET || crypto.randomBytes(32).toString('hex');

const loginOtpStore = new Map<string, LoginOtpChallengeRecord>();
const sendBuckets = new Map<string, number[]>();
const verifyBuckets = new Map<string, number[]>();

function hashPhoneKey(phoneE164: string): string {
  return crypto.createHmac('sha256', LOGIN_OTP_SECRET).update(phoneE164).digest('hex');
}

function hashOtpCode(code: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(code).digest('hex');
}

function encodeBase64Url(buf: Buffer | string): string {
  const b = typeof buf === 'string' ? Buffer.from(buf, 'utf-8') : buf;
  return b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLength), 'base64');
}

export function issuePhoneSessionToken(payload: SignedPhoneSessionPayload): string {
  const bodyB64 = encodeBase64Url(JSON.stringify(payload));
  const sigB64 = encodeBase64Url(
    crypto.createHmac('sha256', LOGIN_OTP_SECRET).update(`bbphone.${bodyB64}`).digest(),
  );
  return `bbphone.${bodyB64}.${sigB64}`;
}

export function verifyPhoneSessionToken(
  token: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): SignedPhoneSessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'bbphone') {
    return null;
  }
  const [, bodyB64, sigB64] = parts;
  const expectedSig = encodeBase64Url(
    crypto.createHmac('sha256', LOGIN_OTP_SECRET).update(`bbphone.${bodyB64}`).digest(),
  );
  const sigBuf = Buffer.from(sigB64, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(decodeBase64Url(bodyB64).toString('utf-8')) as SignedPhoneSessionPayload;
    if (
      !parsed ||
      typeof parsed.sub !== 'string' ||
      typeof parsed.phone !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    // Hard production guard: never accept MVP demo-fixed-OTP sessions in production
    if (parsed.authMode === 'twilio_demo_fixed_otp' && envConfig.nodeEnv === 'production') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function resolveDemoFixedOtpForPhone(
  phoneE164: string,
  override?: DemoOtpPolicyOverride,
): { matched: boolean; fixedOtp: string } {
  const effectiveNodeEnv = override?.nodeEnv ?? envConfig.nodeEnv;
  if (effectiveNodeEnv === 'production') {
    return { matched: false, fixedOtp: '' };
  }
  const enabled = override?.enabled ?? envConfig.demoPhoneAuthEnabled;
  if (!enabled) {
    return { matched: false, fixedOtp: '' };
  }
  const configuredPhone = normalizePhoneE164(
    override?.demoPhoneNumber ?? envConfig.demoPhoneNumber,
  );
  const configuredOtp = (override?.demoPhoneOtp ?? envConfig.demoPhoneOtp).trim();
  if (!configuredPhone || !/^\d{6}$/.test(configuredOtp)) {
    return { matched: false, fixedOtp: '' };
  }
  if (phoneE164 !== configuredPhone) {
    return { matched: false, fixedOtp: '' };
  }
  return { matched: true, fixedOtp: configuredOtp };
}

function checkSlidingWindow(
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

function pruneStaleLoginOtps(now: number): void {
  const GRACE_MS = 30 * 60 * 1000;
  for (const [id, rec] of loginOtpStore.entries()) {
    const refTs = rec.usedAt || rec.expiresAt;
    if (now - refTs > GRACE_MS) {
      loginOtpStore.delete(id);
    }
  }
}

/**
 * Enforces server-side phone normalization and sliding-window abuse rate limits
 * BEFORE dispatching a Firebase Phone Auth SMS or server SMS challenge.
 * No resend cooldown is imposed: resends are immediately available after each request completes.
 */
export function evaluateLoginOtpSendThrottle(params: {
  phoneRaw: string;
  clientIp: string;
  nowMs?: number;
}) {
  const now = params.nowMs ?? Date.now();
  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  if (!phoneE164) {
    return {
      ok: false as const,
      statusCode: 400,
      codeError: 'INVALID_PHONE',
      error: 'Enter a valid mobile number with country code (for example, +919876543210).',
    };
  }

  const phoneHash = hashPhoneKey(phoneE164);
  const ipHash = hashPhoneKey(params.clientIp || 'unknown');

  const phoneWindow = checkSlidingWindow(
    sendBuckets,
    `phone:${phoneHash}`,
    LOGIN_OTP_MAX_SENDS_PER_WINDOW,
    LOGIN_OTP_RATE_WINDOW_MS,
    now,
  );
  if (!phoneWindow.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: phoneWindow.retryAfterSeconds,
      error: `Too many login OTP requests. Please wait ${phoneWindow.retryAfterSeconds}s before trying again.`,
    };
  }

  const ipWindow = checkSlidingWindow(
    sendBuckets,
    `ip:${ipHash}`,
    LOGIN_OTP_MAX_SENDS_PER_WINDOW * 2,
    LOGIN_OTP_RATE_WINDOW_MS,
    now,
  );
  if (!ipWindow.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: ipWindow.retryAfterSeconds,
      error: `Too many OTP requests from this network. Please wait ${ipWindow.retryAfterSeconds}s.`,
    };
  }

  return {
    ok: true as const,
    phoneE164,
    phoneHash,
    maskedPhone: maskPhoneNumber(phoneE164),
    resendAfterSeconds: 0,
    remainingRequests: phoneWindow.remaining,
  };
}

/**
 * Enforces server-side verification attempt rate limiting for Firebase Phone Auth login confirmations.
 */
export function evaluateLoginOtpVerifyGuard(params: {
  phoneRaw: string;
  clientIp: string;
  nowMs?: number;
}) {
  const now = params.nowMs ?? Date.now();
  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  if (!phoneE164) {
    return {
      ok: false as const,
      statusCode: 400,
      codeError: 'INVALID_PHONE',
      error: 'Invalid phone number for verification.',
    };
  }

  const phoneHash = hashPhoneKey(phoneE164);
  const ipHash = hashPhoneKey(params.clientIp || 'unknown');

  const phoneWindow = checkSlidingWindow(
    verifyBuckets,
    `vphone:${phoneHash}`,
    LOGIN_OTP_MAX_VERIFIES_PER_WINDOW,
    LOGIN_OTP_RATE_WINDOW_MS,
    now,
  );
  if (!phoneWindow.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: phoneWindow.retryAfterSeconds,
      error: `Too many verification attempts. Wait ${phoneWindow.retryAfterSeconds}s before trying again.`,
    };
  }

  const ipWindow = checkSlidingWindow(
    verifyBuckets,
    `vip:${ipHash}`,
    LOGIN_OTP_MAX_VERIFIES_PER_WINDOW * 2,
    LOGIN_OTP_RATE_WINDOW_MS,
    now,
  );
  if (!ipWindow.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: ipWindow.retryAfterSeconds,
      error: `Too many verification attempts from this network. Wait ${ipWindow.retryAfterSeconds}s.`,
    };
  }

  return {
    ok: true as const,
    remainingAttemptsInWindow: phoneWindow.remaining,
  };
}

/**
 * Generates a server-side 6-digit login OTP and dispatches it strictly out-of-band.
 * Never returns the OTP code in the response or logs it.
 */
export async function issueServerLoginOtp(params: {
  phoneRaw: string;
  clientIp: string;
  ttlMs?: number;
  nowMs?: number;
  deliveryAdapter?: OtpDeliveryAdapter;
  demoPolicyOverride?: DemoOtpPolicyOverride;
}) {
  const now = params.nowMs ?? Date.now();
  pruneStaleLoginOtps(now);

  const throttle = evaluateLoginOtpSendThrottle({
    phoneRaw: params.phoneRaw,
    clientIp: params.clientIp,
    nowMs: now,
  });
  if (!throttle.ok) {
    return throttle;
  }

  // Supersede any existing unused active login OTP for the same phone hash
  for (const existing of loginOtpStore.values()) {
    if (existing.phoneHash === throttle.phoneHash && !existing.used && !existing.superseded) {
      existing.superseded = true;
    }
  }

  // MVP Demo Fixed-OTP Guard: strictly restricted to the single explicitly configured demo number
  // in non-production environments. All other phone numbers receive a cryptographically random OTP.
  const demoMatch = resolveDemoFixedOtpForPhone(throttle.phoneE164, params.demoPolicyOverride);
  const code = demoMatch.matched
    ? demoMatch.fixedOtp
    : String(crypto.randomInt(100000, 1000000));
  const authMode: PhoneAuthMode = demoMatch.matched ? 'twilio_demo_fixed_otp' : 'twilio_sms_otp';

  const salt = crypto.randomBytes(16).toString('hex');
  const sessionId = `lotp_${crypto.randomBytes(12).toString('hex')}`;
  const effectiveTtl =
    typeof params.ttlMs === 'number' && params.ttlMs > 0 ? params.ttlMs : LOGIN_OTP_TTL_MS;
  const expiresAt = now + effectiveTtl;

  const deliveryFn = params.deliveryAdapter || sendOtpViaSms;
  const delivery = await deliveryFn({
    toPhoneE164: throttle.phoneE164,
    purpose: 'login',
    code,
    expiresMinutes: Math.max(1, Math.round(effectiveTtl / 60000)),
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
        'Unable to deliver login verification code right now. Please try again later.',
    };
  }

  loginOtpStore.set(sessionId, {
    sessionId,
    phoneE164: throttle.phoneE164,
    phoneHash: throttle.phoneHash,
    maskedPhone: throttle.maskedPhone,
    hash: hashOtpCode(code, salt),
    salt,
    authMode,
    createdAt: now,
    expiresAt,
    attempts: 0,
    used: false,
    usedAt: null,
    superseded: false,
  });

  return {
    ok: true as const,
    sessionId,
    phoneE164: throttle.phoneE164,
    maskedPhone: throttle.maskedPhone,
    deliveryChannel: delivery.channel,
    providerMessageId: delivery.providerMessageId,
    expiresAt: new Date(expiresAt).toISOString(),
    ttlSeconds: Math.round(effectiveTtl / 1000),
    resendAfterSeconds: 0,
    remainingRequests: throttle.remainingRequests,
  };
}

/**
 * Verifies a server-issued 6-digit login OTP with timing-safe comparison, single-use invalidation,
 * expiry check, attempt lockout, and rate limiting.
 */
export function verifyServerLoginOtp(params: {
  sessionId: string;
  phoneRaw: string;
  code: string;
  clientIp: string;
  nowMs?: number;
}) {
  const now = params.nowMs ?? Date.now();
  pruneStaleLoginOtps(now);

  const guard = evaluateLoginOtpVerifyGuard({
    phoneRaw: params.phoneRaw,
    clientIp: params.clientIp,
    nowMs: now,
  });
  if (!guard.ok) {
    return {
      verified: false as const,
      statusCode: guard.statusCode,
      codeError: guard.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in guard ? guard.retryAfterSeconds : undefined,
      error: guard.error,
    };
  }

  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  const record = loginOtpStore.get(params.sessionId.trim());
  if (!phoneE164 || !record) {
    return {
      verified: false as const,
      statusCode: 400,
      codeError: 'INVALID_OR_EXPIRED_OTP',
      error: 'Verification code is invalid or has expired. Request a new code.',
    };
  }

  // Bind session strictly to the same phone number
  if (record.phoneHash !== hashPhoneKey(phoneE164)) {
    return {
      verified: false as const,
      statusCode: 400,
      codeError: 'INVALID_OR_EXPIRED_OTP',
      error: 'Verification code is invalid or has expired. Request a new code.',
    };
  }

  if (record.superseded) {
    return {
      verified: false as const,
      statusCode: 410,
      codeError: 'OTP_SUPERSEDED',
      error: 'This verification code was replaced by a newer code. Enter the latest code.',
    };
  }

  if (record.used) {
    return {
      verified: false as const,
      statusCode: 409,
      codeError: 'OTP_ALREADY_USED',
      error: 'This verification code has already been used. Request a new code to sign in.',
    };
  }

  if (record.expiresAt <= now) {
    return {
      verified: false as const,
      statusCode: 410,
      codeError: 'OTP_EXPIRED',
      error: 'This verification code has expired. Request a fresh code.',
    };
  }

  if (record.attempts >= LOGIN_OTP_MAX_ATTEMPTS) {
    return {
      verified: false as const,
      statusCode: 429,
      codeError: 'MAX_ATTEMPTS_EXCEEDED',
      error: 'Too many incorrect attempts. This code is locked—request a new code.',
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
    const remaining = Math.max(0, LOGIN_OTP_MAX_ATTEMPTS - record.attempts);
    return {
      verified: false as const,
      statusCode: remaining === 0 ? 429 : 400,
      codeError: remaining === 0 ? 'MAX_ATTEMPTS_EXCEEDED' : 'INVALID_OTP',
      remainingAttempts: remaining,
      error:
        remaining > 0
          ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many incorrect attempts. This code is locked—request a new code.',
    };
  }

  record.used = true;
  record.usedAt = now;
  const verifiedAt = new Date(now).toISOString();
  const verificationProof = `bblogin_${crypto
    .createHmac('sha256', LOGIN_OTP_SECRET)
    .update(`${record.sessionId}:${record.phoneHash}:${verifiedAt}`)
    .digest('hex')
    .slice(0, 48)}`;

  const nowSec = Math.floor(now / 1000);
  const uid = `phone_${record.phoneHash.slice(0, 20)}`;
  const displayName =
    record.authMode === 'twilio_demo_fixed_otp'
      ? 'Brithak Bandhu Demo Account'
      : `Member ${record.maskedPhone}`;

  const sessionToken = issuePhoneSessionToken({
    sub: uid,
    phone: record.phoneE164,
    maskedPhone: record.maskedPhone,
    displayName,
    authMode: record.authMode,
    iat: nowSec,
    exp: nowSec + PHONE_SESSION_TTL_SEC,
  });

  return {
    verified: true as const,
    verifiedAt,
    phoneE164: record.phoneE164,
    maskedPhone: record.maskedPhone,
    verificationProof,
    sessionToken,
    authMode: record.authMode,
    user: {
      uid,
      phoneNumber: record.phoneE164,
      maskedPhone: record.maskedPhone,
      displayName,
      authMode: record.authMode,
    },
  };
}

export function _resetLoginOtpServiceForTests(): void {
  loginOtpStore.clear();
  sendBuckets.clear();
  verifyBuckets.clear();
}
