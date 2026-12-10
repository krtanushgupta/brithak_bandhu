import crypto from 'node:crypto';
import { envConfig } from '../config/env.ts';
import { maskPhoneNumber, normalizePhoneE164 } from './smsService.ts';

export type VerifyPurpose = 'registration' | 'login';
export type RegistrationRole = 'worker' | 'contractor' | 'builder';

export interface TwilioVerifyStartResponse {
  ok: boolean;
  httpStatus: number;
  sid?: string;
  status?: string;
  channel?: string;
  twilioCode?: number;
  errorMessage?: string;
}

export interface TwilioVerifyCheckResponse {
  ok: boolean;
  httpStatus: number;
  sid?: string;
  status?: string;
  valid?: boolean;
  twilioCode?: number;
  errorMessage?: string;
}

export interface TwilioVerifyTransport {
  startVerification: (params: {
    toPhoneE164: string;
    channel: 'sms';
  }) => Promise<TwilioVerifyStartResponse>;
  checkVerification: (params: {
    toPhoneE164: string;
    code: string;
  }) => Promise<TwilioVerifyCheckResponse>;
}

interface ActiveVerifyChallenge {
  challengeId: string;
  phoneHash: string;
  maskedPhone: string;
  purpose: VerifyPurpose;
  role?: RegistrationRole;
  boundUid?: string;
  verifySid: string;
  createdAt: number;
  expiresAt: number;
  failedAttempts: number;
  approved: boolean;
  superseded: boolean;
}

interface IssuedPhoneVerificationProof {
  tokenId: string;
  tokenHash: string;
  phoneHash: string;
  phoneE164: string;
  maskedPhone: string;
  purpose: VerifyPurpose;
  role?: RegistrationRole;
  boundUid?: string;
  verifySid: string;
  attestationHash: string;
  verifiedAt: string;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
  consumedAt: number | null;
}

export const TWILIO_VERIFY_CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes (matches Twilio Verify default)
export const TWILIO_VERIFY_PROOF_TTL_MS = 15 * 60 * 1000; // 15 minutes to finish registration
export const TWILIO_VERIFY_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const TWILIO_VERIFY_MAX_SENDS_PER_PHONE = 5;
export const TWILIO_VERIFY_MAX_SENDS_PER_IP = 10;
export const TWILIO_VERIFY_MAX_CHECKS_PER_CHALLENGE = 5;
export const TWILIO_VERIFY_MAX_CHECKS_PER_PHONE = 10;
export const TWILIO_VERIFY_MAX_CHECKS_PER_IP = 20;

const PROOF_SIGNING_SECRET =
  process.env.OTP_ATTESTATION_SECRET || crypto.randomBytes(32).toString('hex');

const activeChallenges = new Map<string, ActiveVerifyChallenge>();
const verifiedProofs = new Map<string, IssuedPhoneVerificationProof>();
const sendBuckets = new Map<string, number[]>();
const checkBuckets = new Map<string, number[]>();

export function isTwilioVerifyConfigured(): boolean {
  return Boolean(
    envConfig.twilioAccountSid &&
      envConfig.twilioAuthToken &&
      envConfig.twilioVerifyServiceSid,
  );
}

function hashValue(val: string): string {
  return crypto.createHmac('sha256', PROOF_SIGNING_SECRET).update(val).digest('hex');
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

function pruneExpiredState(now: number): void {
  const GRACE_MS = 30 * 60 * 1000;
  for (const [id, ch] of activeChallenges.entries()) {
    if (now - ch.expiresAt > GRACE_MS) {
      activeChallenges.delete(id);
    }
  }
  for (const [id, pr] of verifiedProofs.entries()) {
    const refTs = pr.consumedAt || pr.expiresAt;
    if (now - refTs > GRACE_MS) {
      verifiedProofs.delete(id);
    }
  }
}

/**
 * Real Twilio Verify API v2 HTTP transport.
 * Uses server-side TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_VERIFY_SERVICE_SID.
 * Never logs OTP codes, auth tokens, or unmasked phone numbers.
 */
export function createLiveTwilioVerifyTransport(): TwilioVerifyTransport {
  const getAuthHeader = () =>
    Buffer.from(`${envConfig.twilioAccountSid}:${envConfig.twilioAuthToken}`).toString('base64');

  const getBaseUrl = () =>
    `https://verify.twilio.com/v2/Services/${encodeURIComponent(envConfig.twilioVerifyServiceSid)}`;

  return {
    async startVerification({ toPhoneE164, channel }) {
      const endpoint = `${getBaseUrl()}/Verifications`;
      const body = new URLSearchParams({
        To: toPhoneE164,
        Channel: channel,
      });

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${getAuthHeader()}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
        });

        const data = (await res.json().catch(() => ({}))) as {
          sid?: string;
          status?: string;
          channel?: string;
          code?: number;
          message?: string;
        };

        if (!res.ok) {
          return {
            ok: false,
            httpStatus: res.status,
            twilioCode: typeof data.code === 'number' ? data.code : undefined,
            errorMessage:
              typeof data.message === 'string'
                ? data.message
                : `Twilio Verify rejected request (HTTP ${res.status}).`,
          };
        }

        return {
          ok: true,
          httpStatus: res.status,
          sid: typeof data.sid === 'string' ? data.sid : undefined,
          status: typeof data.status === 'string' ? data.status : 'pending',
          channel: typeof data.channel === 'string' ? data.channel : channel,
        };
      } catch {
        return {
          ok: false,
          httpStatus: 502,
          errorMessage: 'Unable to reach Twilio Verify API. Please try again shortly.',
        };
      }
    },

    async checkVerification({ toPhoneE164, code }) {
      const endpoint = `${getBaseUrl()}/VerificationCheck`;
      const body = new URLSearchParams({
        To: toPhoneE164,
        Code: code,
      });

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${getAuthHeader()}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
        });

        const data = (await res.json().catch(() => ({}))) as {
          sid?: string;
          status?: string;
          valid?: boolean;
          code?: number;
          message?: string;
        };

        if (!res.ok) {
          return {
            ok: false,
            httpStatus: res.status,
            twilioCode: typeof data.code === 'number' ? data.code : undefined,
            errorMessage:
              typeof data.message === 'string'
                ? data.message
                : `Twilio Verify check failed (HTTP ${res.status}).`,
          };
        }

        return {
          ok: true,
          httpStatus: res.status,
          sid: typeof data.sid === 'string' ? data.sid : undefined,
          status: typeof data.status === 'string' ? data.status : 'pending',
          valid: Boolean(data.valid),
        };
      } catch {
        return {
          ok: false,
          httpStatus: 502,
          errorMessage: 'Unable to reach Twilio Verify API to verify code. Please try again.',
        };
      }
    },
  };
}

/**
 * Step A: Request a real SMS OTP via Twilio Verify API v2.
 * Validates & normalizes E.164 phone with NO application-level resend delay or send throttling.
 * If Twilio Verify independently rejects the request, surfaces Twilio's actual error message.
 * NEVER marks the phone as verified merely because the SMS was requested.
 */
export async function sendTwilioVerifyOtp(params: {
  phoneRaw: string;
  clientIp: string;
  purpose?: VerifyPurpose;
  role?: RegistrationRole;
  boundUid?: string;
  nowMs?: number;
  transport?: TwilioVerifyTransport;
}) {
  const now = params.nowMs ?? Date.now();
  const purpose: VerifyPurpose = params.purpose || 'registration';
  pruneExpiredState(now);

  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  if (!phoneE164) {
    return {
      ok: false as const,
      statusCode: 400,
      codeError: 'INVALID_PHONE',
      error: 'Enter a valid mobile number with country code (for example, +919876543210).',
    };
  }

  const phoneHash = hashValue(phoneE164);
  const ipHash = hashValue(params.clientIp || 'unknown');

  // Enforce sliding-window send rate limits (no per-resend cooldown delay)
  const phoneWindow = checkSlidingWindow(
    sendBuckets,
    `vsend_phone:${phoneHash}`,
    TWILIO_VERIFY_MAX_SENDS_PER_PHONE,
    TWILIO_VERIFY_RATE_WINDOW_MS,
    now,
  );
  if (!phoneWindow.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: phoneWindow.retryAfterSeconds,
      error: `Too many OTP requests for this number. Wait ${phoneWindow.retryAfterSeconds}s before trying again.`,
    };
  }

  const ipWindow = checkSlidingWindow(
    sendBuckets,
    `vsend_ip:${ipHash}`,
    TWILIO_VERIFY_MAX_SENDS_PER_IP,
    TWILIO_VERIFY_RATE_WINDOW_MS,
    now,
  );
  if (!ipWindow.allowed) {
    return {
      ok: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: ipWindow.retryAfterSeconds,
      error: `Too many OTP requests from this network. Wait ${ipWindow.retryAfterSeconds}s.`,
    };
  }

  if (!params.transport && !isTwilioVerifyConfigured()) {
    return {
      ok: false as const,
      statusCode: 503,
      codeError: 'TWILIO_VERIFY_NOT_CONFIGURED',
      error:
        'Twilio Verify is not configured on the server. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_VERIFY_SERVICE_SID in server environment variables.',
    };
  }

  const transport = params.transport || createLiveTwilioVerifyTransport();
  const providerRes = await transport.startVerification({
    toPhoneE164: phoneE164,
    channel: 'sms',
  });

  if (!providerRes.ok) {
    if (providerRes.httpStatus === 429 || providerRes.twilioCode === 60203) {
      return {
        ok: false as const,
        statusCode: 429,
        codeError: 'TWILIO_RATE_LIMITED',
        error:
          providerRes.errorMessage ||
          'Twilio Verify rejected this request due to provider rate limits (HTTP 429).',
      };
    }
    if (providerRes.httpStatus === 400 || providerRes.twilioCode === 60200) {
      return {
        ok: false as const,
        statusCode: 400,
        codeError: 'INVALID_PHONE',
        error:
          providerRes.errorMessage ||
          'Twilio Verify rejected this phone number. Check the country code and number format.',
      };
    }
    return {
      ok: false as const,
      statusCode: 502,
      codeError: 'TWILIO_VERIFY_SEND_FAILED',
      error:
        providerRes.errorMessage ||
        'Unable to send verification SMS via Twilio Verify. Please try again shortly.',
    };
  }

  // Supersede any previous active challenge for the same phone number
  for (const ch of activeChallenges.values()) {
    if (ch.phoneHash === phoneHash && !ch.approved && !ch.superseded) {
      ch.superseded = true;
    }
  }

  const challengeId = `tvch_${crypto.randomBytes(10).toString('hex')}`;
  const maskedPhone = maskPhoneNumber(phoneE164);
  const expiresAt = now + TWILIO_VERIFY_CHALLENGE_TTL_MS;

  activeChallenges.set(challengeId, {
    challengeId,
    phoneHash,
    maskedPhone,
    purpose,
    role: params.role,
    boundUid: params.boundUid,
    verifySid: providerRes.sid || `VE_${crypto.randomBytes(8).toString('hex')}`,
    createdAt: now,
    expiresAt,
    failedAttempts: 0,
    approved: false,
    superseded: false,
  });

  return {
    ok: true as const,
    challengeId,
    phoneE164,
    maskedPhone,
    channel: 'sms' as const,
    status: providerRes.status || 'pending',
    phoneVerified: false as const,
    resendAfterSeconds: 0,
    expiresAt: new Date(expiresAt).toISOString(),
    remainingRequests: phoneWindow.remaining,
    message: `Verification SMS requested for ${maskedPhone}. Enter the 6-digit code to verify your phone.`,
  };
}

/**
 * Step B: Verify the submitted 6-digit OTP via Twilio Verify VerificationCheck API.
 * Only approves when Twilio Verify explicitly returns status === "approved".
 * Never trusts client-side state; issues a single-use server-side verification token.
 */
export async function checkTwilioVerifyOtp(params: {
  phoneRaw: string;
  code: string;
  clientIp: string;
  challengeId?: string;
  purpose?: VerifyPurpose;
  role?: RegistrationRole;
  boundUid?: string;
  nowMs?: number;
  transport?: TwilioVerifyTransport;
}) {
  const now = params.nowMs ?? Date.now();
  const purpose: VerifyPurpose = params.purpose || 'registration';
  pruneExpiredState(now);

  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  if (!phoneE164) {
    return {
      verified: false as const,
      statusCode: 400,
      codeError: 'INVALID_PHONE',
      error: 'Enter a valid mobile number in international E.164 format.',
    };
  }

  const cleanCode = params.code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      verified: false as const,
      statusCode: 400,
      codeError: 'INVALID_OTP_FORMAT',
      error: 'Enter the complete 6-digit numeric verification code.',
    };
  }

  const phoneHash = hashValue(phoneE164);
  const ipHash = hashValue(params.clientIp || 'unknown');

  // Sliding-window verification rate limits
  const phoneWindow = checkSlidingWindow(
    checkBuckets,
    `vcheck_phone:${phoneHash}`,
    TWILIO_VERIFY_MAX_CHECKS_PER_PHONE,
    TWILIO_VERIFY_RATE_WINDOW_MS,
    now,
  );
  if (!phoneWindow.allowed) {
    return {
      verified: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: phoneWindow.retryAfterSeconds,
      error: `Too many verification attempts. Wait ${phoneWindow.retryAfterSeconds}s before trying again.`,
    };
  }

  const ipWindow = checkSlidingWindow(
    checkBuckets,
    `vcheck_ip:${ipHash}`,
    TWILIO_VERIFY_MAX_CHECKS_PER_IP,
    TWILIO_VERIFY_RATE_WINDOW_MS,
    now,
  );
  if (!ipWindow.allowed) {
    return {
      verified: false as const,
      statusCode: 429,
      codeError: 'RATE_LIMITED',
      retryAfterSeconds: ipWindow.retryAfterSeconds,
      error: `Too many verification attempts from this network. Wait ${ipWindow.retryAfterSeconds}s.`,
    };
  }

  // Locate matching active challenge metadata (if issued on this server)
  let challenge: ActiveVerifyChallenge | undefined;
  if (params.challengeId && params.challengeId.trim()) {
    challenge = activeChallenges.get(params.challengeId.trim());
    if (challenge && challenge.phoneHash !== phoneHash) {
      return {
        verified: false as const,
        statusCode: 400,
        codeError: 'PHONE_MISMATCH',
        error: 'Phone number does not match the active OTP request. Request a fresh code.',
      };
    }
  } else {
    challenge = Array.from(activeChallenges.values())
      .filter((ch) => ch.phoneHash === phoneHash && !ch.superseded)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  }

  if (challenge) {
    if (challenge.boundUid && params.boundUid && challenge.boundUid !== params.boundUid) {
      return {
        verified: false as const,
        statusCode: 403,
        codeError: 'USER_MISMATCH',
        error: 'This verification session belongs to a different account.',
      };
    }
    if (challenge.superseded) {
      return {
        verified: false as const,
        statusCode: 410,
        codeError: 'OTP_SUPERSEDED',
        error: 'A newer verification code was requested. Please enter the latest 6-digit code.',
      };
    }
    if (challenge.approved) {
      return {
        verified: false as const,
        statusCode: 409,
        codeError: 'OTP_ALREADY_USED',
        error: 'This verification code has already been used.',
      };
    }
    if (challenge.expiresAt <= now) {
      return {
        verified: false as const,
        statusCode: 410,
        codeError: 'OTP_EXPIRED',
        error: 'Verification code has expired. Request a new 6-digit code.',
      };
    }
    if (challenge.failedAttempts >= TWILIO_VERIFY_MAX_CHECKS_PER_CHALLENGE) {
      return {
        verified: false as const,
        statusCode: 429,
        codeError: 'MAX_ATTEMPTS_EXCEEDED',
        error: 'Maximum verification attempts exceeded for this code. Request a fresh OTP.',
      };
    }
  }

  if (!params.transport && !isTwilioVerifyConfigured()) {
    return {
      verified: false as const,
      statusCode: 503,
      codeError: 'TWILIO_VERIFY_NOT_CONFIGURED',
      error:
        'Twilio Verify is not configured on the server. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_VERIFY_SERVICE_SID.',
    };
  }

  const transport = params.transport || createLiveTwilioVerifyTransport();
  const providerRes = await transport.checkVerification({
    toPhoneE164: phoneE164,
    code: cleanCode,
  });

  if (!providerRes.ok) {
    // Twilio Verify returns 404 (code 20404) when the verification expired, was already approved, or never existed
    if (providerRes.httpStatus === 404 || providerRes.twilioCode === 20404) {
      return {
        verified: false as const,
        statusCode: 410,
        codeError: 'OTP_EXPIRED',
        error: 'This verification code has expired or was not found. Request a new OTP.',
      };
    }
    if (providerRes.httpStatus === 429 || providerRes.twilioCode === 60202) {
      return {
        verified: false as const,
        statusCode: 429,
        codeError: 'MAX_ATTEMPTS_EXCEEDED',
        error: 'Too many incorrect verification attempts. Request a fresh OTP to continue.',
      };
    }
    return {
      verified: false as const,
      statusCode: 502,
      codeError: 'TWILIO_VERIFY_CHECK_FAILED',
      error:
        providerRes.errorMessage ||
        'Unable to validate verification code with Twilio Verify. Please try again.',
    };
  }

  const normalizedStatus = (providerRes.status || '').toLowerCase();

  // STRICT REQUIREMENT: Only approve when Twilio Verify status is explicitly "approved"
  if (normalizedStatus !== 'approved') {
    if (normalizedStatus === 'expired' || normalizedStatus === 'canceled') {
      return {
        verified: false as const,
        statusCode: 410,
        codeError: 'OTP_EXPIRED',
        error: 'This verification code has expired or was canceled. Request a fresh OTP.',
      };
    }
    if (normalizedStatus === 'max_attempts_reached') {
      return {
        verified: false as const,
        statusCode: 429,
        codeError: 'MAX_ATTEMPTS_EXCEEDED',
        error: 'Maximum verification attempts exceeded. Request a new OTP.',
      };
    }

    if (challenge) {
      challenge.failedAttempts += 1;
      const remaining = Math.max(
        0,
        TWILIO_VERIFY_MAX_CHECKS_PER_CHALLENGE - challenge.failedAttempts,
      );
      return {
        verified: false as const,
        statusCode: remaining === 0 ? 429 : 400,
        codeError: remaining === 0 ? 'MAX_ATTEMPTS_EXCEEDED' : 'INVALID_OTP',
        remainingAttempts: remaining,
        error:
          remaining > 0
            ? `Incorrect 6-digit verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Maximum verification attempts exceeded. Request a fresh OTP.',
      };
    }

    return {
      verified: false as const,
      statusCode: 400,
      codeError: 'INVALID_OTP',
      error: 'Incorrect 6-digit verification code. Check your SMS and try again.',
    };
  }

  if (challenge) {
    challenge.approved = true;
  }

  // Generate single-use server-side verification proof + attestation matching firestore.rules ^bbpv_[a-f0-9]{48}$
  const verifiedAt = new Date(now).toISOString();
  const tokenId = `pvtok_${crypto.randomBytes(12).toString('hex')}`;
  const rawSecret = crypto.randomBytes(20).toString('hex');
  const verificationToken = `${tokenId}.${rawSecret}`;
  const verifySid = providerRes.sid || challenge?.verifySid || `VE_${crypto.randomBytes(8).toString('hex')}`;

  const attestationHash = `bbpv_${crypto
    .createHmac('sha256', PROOF_SIGNING_SECRET)
    .update(`${tokenId}:${verifySid}:${phoneHash}:${params.boundUid || 'anon'}:${verifiedAt}`)
    .digest('hex')
    .slice(0, 48)}`;

  const maskedPhone = maskPhoneNumber(phoneE164);

  verifiedProofs.set(tokenId, {
    tokenId,
    tokenHash: hashValue(verificationToken),
    phoneHash,
    phoneE164,
    maskedPhone,
    purpose: challenge?.purpose || purpose,
    role: params.role || challenge?.role,
    boundUid: params.boundUid || challenge?.boundUid,
    verifySid,
    attestationHash,
    verifiedAt,
    createdAt: now,
    expiresAt: now + TWILIO_VERIFY_PROOF_TTL_MS,
    consumed: false,
    consumedAt: null,
  });

  return {
    verified: true as const,
    status: 'approved' as const,
    phoneE164,
    maskedPhone,
    verifiedAt,
    verificationToken,
    attestationHash,
    expiresAt: new Date(now + TWILIO_VERIFY_PROOF_TTL_MS).toISOString(),
  };
}

/**
 * Step D: Authoritative server-side registration gate.
 * Verifies and atomically consumes a single-use Twilio Verify proof before allowing
 * Worker or Contractor registration to store a trusted phone-verified status.
 */
export function consumeRegistrationPhoneProof(params: {
  uid: string;
  phoneRaw: string;
  role: RegistrationRole;
  verificationToken?: string;
  firebaseAuthPhoneNumber?: string;
  nowMs?: number;
}) {
  const now = params.nowMs ?? Date.now();
  pruneExpiredState(now);

  const phoneE164 = normalizePhoneE164(params.phoneRaw);
  if (!phoneE164) {
    return {
      trusted: false as const,
      statusCode: 400,
      codeError: 'INVALID_PHONE',
      error: 'A valid E.164 mobile number is required to complete registration.',
    };
  }

  // If the user is already authenticated via Firebase Phone Auth with this exact phone number,
  // issue a trusted server attestation without requiring a redundant SMS.
  if (params.firebaseAuthPhoneNumber) {
    const authPhoneE164 = normalizePhoneE164(params.firebaseAuthPhoneNumber);
    if (authPhoneE164 && authPhoneE164 === phoneE164) {
      const verifiedAt = new Date(now).toISOString();
      const attestationHash = `bbpv_${crypto
        .createHmac('sha256', PROOF_SIGNING_SECRET)
        .update(`fbauth:${params.uid}:${hashValue(phoneE164)}:${verifiedAt}`)
        .digest('hex')
        .slice(0, 48)}`;
      return {
        trusted: true as const,
        source: 'firebase_phone_auth' as const,
        phoneE164,
        maskedPhone: maskPhoneNumber(phoneE164),
        phoneVerified: true as const,
        phoneVerifiedAt: verifiedAt,
        phoneVerificationAttestation: attestationHash,
      };
    }
  }

  const rawToken = (params.verificationToken || '').trim();
  const dotIdx = rawToken.indexOf('.');
  if (!rawToken || dotIdx <= 0) {
    return {
      trusted: false as const,
      statusCode: 403,
      codeError: 'PHONE_VERIFICATION_REQUIRED',
      error: 'You must verify your mobile number via SMS OTP before completing registration.',
    };
  }

  const tokenId = rawToken.slice(0, dotIdx);
  const proof = verifiedProofs.get(tokenId);
  if (!proof) {
    return {
      trusted: false as const,
      statusCode: 403,
      codeError: 'INVALID_VERIFICATION_PROOF',
      error: 'Phone verification proof is missing or expired. Please verify your phone number again.',
    };
  }

  const submittedHash = Buffer.from(hashValue(rawToken), 'utf-8');
  const storedHash = Buffer.from(proof.tokenHash, 'utf-8');
  const validToken =
    submittedHash.length === storedHash.length &&
    crypto.timingSafeEqual(submittedHash, storedHash);

  if (!validToken) {
    return {
      trusted: false as const,
      statusCode: 403,
      codeError: 'INVALID_VERIFICATION_PROOF',
      error: 'Invalid phone verification proof. Please verify your mobile number again.',
    };
  }

  if (proof.consumed) {
    return {
      trusted: false as const,
      statusCode: 409,
      codeError: 'PROOF_ALREADY_USED',
      error: 'This phone verification has already been used. Request a fresh OTP if needed.',
    };
  }

  if (proof.expiresAt <= now) {
    return {
      trusted: false as const,
      statusCode: 410,
      codeError: 'PROOF_EXPIRED',
      error: 'Your phone verification session expired. Please verify your phone number again.',
    };
  }

  if (proof.boundUid && proof.boundUid !== params.uid) {
    return {
      trusted: false as const,
      statusCode: 403,
      codeError: 'USER_MISMATCH',
      error: 'This phone verification belongs to a different authenticated account.',
    };
  }

  if (proof.phoneHash !== hashValue(phoneE164)) {
    return {
      trusted: false as const,
      statusCode: 400,
      codeError: 'PHONE_MISMATCH',
      error: 'The submitted phone number does not match the verified phone number.',
    };
  }

  if (proof.role && proof.role !== params.role) {
    return {
      trusted: false as const,
      statusCode: 400,
      codeError: 'ROLE_MISMATCH',
      error: 'Phone verification was completed for a different registration role. Please re-verify.',
    };
  }

  // Atomically consume proof (single-use)
  proof.consumed = true;
  proof.consumedAt = now;

  return {
    trusted: true as const,
    source: 'twilio_verify' as const,
    phoneE164: proof.phoneE164,
    maskedPhone: proof.maskedPhone,
    phoneVerified: true as const,
    phoneVerifiedAt: proof.verifiedAt,
    phoneVerificationAttestation: proof.attestationHash,
  };
}

export function _resetTwilioVerifyServiceForTests(): void {
  activeChallenges.clear();
  verifiedProofs.clear();
  sendBuckets.clear();
  checkBuckets.clear();
}
