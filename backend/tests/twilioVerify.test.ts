import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { apiRouter } from '../src/routes/api.ts';
import {
  _resetTwilioVerifyServiceForTests,
  checkTwilioVerifyOtp,
  consumeRegistrationPhoneProof,
  sendTwilioVerifyOtp,
  type TwilioVerifyTransport,
} from '../src/services/twilioVerifyService.ts';

interface TestResult {
  suite: string;
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function runCase(suite: string, name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ suite, name, passed: true });
    console.log(`  [PASS] [${suite}] ${name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({ suite, name, passed: false, error: message });
    console.error(`  [FAIL] [${suite}] ${name}: ${message}`);
  }
}

function createMockTwilioVerifyTransport(options?: {
  validCodeByPhone?: Map<string, string>;
  forceStartError?: { ok: false; httpStatus: number; twilioCode?: number; errorMessage?: string };
  forceCheckResponse?: {
    ok: boolean;
    httpStatus: number;
    sid?: string;
    status?: string;
    valid?: boolean;
    twilioCode?: number;
    errorMessage?: string;
  };
}) {
  const validCodes = options?.validCodeByPhone ?? new Map<string, string>();
  const started: Array<{ toPhoneE164: string; channel: 'sms'; sid: string }> = [];
  const checked: Array<{ toPhoneE164: string; code: string }> = [];

  const transport: TwilioVerifyTransport = {
    async startVerification({ toPhoneE164, channel }) {
      if (options?.forceStartError) {
        return options.forceStartError;
      }
      const sid = `VE_test_${started.length + 1}`;
      started.push({ toPhoneE164, channel, sid });
      if (!validCodes.has(toPhoneE164)) {
        validCodes.set(toPhoneE164, '482913');
      }
      return {
        ok: true,
        httpStatus: 201,
        sid,
        status: 'pending',
        channel,
      };
    },

    async checkVerification({ toPhoneE164, code }) {
      checked.push({ toPhoneE164, code });
      if (options?.forceCheckResponse) {
        return options.forceCheckResponse;
      }
      const expected = validCodes.get(toPhoneE164);
      if (!expected) {
        return {
          ok: false,
          httpStatus: 404,
          twilioCode: 20404,
          errorMessage: 'The requested resource /Services/.../VerificationCheck was not found',
        };
      }
      if (code === expected) {
        return {
          ok: true,
          httpStatus: 200,
          sid: `VE_check_${checked.length}`,
          status: 'approved',
          valid: true,
        };
      }
      return {
        ok: true,
        httpStatus: 200,
        sid: `VE_check_${checked.length}`,
        status: 'pending',
        valid: false,
      };
    },
  };

  return { transport, started, checked, validCodes };
}

async function startTestHttpServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);

  return new Promise((resolve) => {
    const server: http.Server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((resClose, rejClose) =>
            server.close((e) => (e ? rejClose(e) : resClose())),
          ),
      });
    });
  });
}

async function main() {
  const capturedLogs: string[] = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  const testCodesUsed = ['482913', '739104', '551928', '918273'];

  const intercept =
    (orig: (...args: unknown[]) => void) =>
    (...args: unknown[]) => {
      const text = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
      capturedLogs.push(text);
      orig(...args);
    };

  console.log = intercept(origLog);
  console.warn = intercept(origWarn);
  console.error = intercept(origError);

  const server = await startTestHttpServer();

  try {
    console.log('\n=== TWILIO VERIFY API v2 — AUTOMATED VERIFICATION SUITE ===');

    // 1. OTP SENDING & E.164 NORMALIZATION
    await runCase(
      'OTP Sending',
      'Normalizes Indian 10-digit & formatted numbers to E.164, rejects malformed phones, and sets phoneVerified=false',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const mock = createMockTwilioVerifyTransport();

        const malformed = await sendTwilioVerifyOtp({
          phoneRaw: '12345',
          clientIp: '10.1.0.1',
          transport: mock.transport,
        });
        assert.equal(malformed.ok, false);
        assert.equal(malformed.statusCode, 400);
        assert.equal(malformed.codeError, 'INVALID_PHONE');
        assert.equal(mock.started.length, 0);

        const tenDigit = await sendTwilioVerifyOtp({
          phoneRaw: '98765 43210',
          clientIp: '10.1.0.1',
          purpose: 'registration',
          role: 'worker',
          transport: mock.transport,
        });
        assert.equal(tenDigit.ok, true);
        assert.equal(tenDigit.phoneE164, '+919876543210');
        assert.equal(tenDigit.maskedPhone, '********3210');
        assert.equal(tenDigit.channel, 'sms');
        assert.equal(tenDigit.status, 'pending');
        assert.equal(tenDigit.phoneVerified, false);
        assert.equal(tenDigit.resendAfterSeconds, 0);
        assert.equal('code' in tenDigit, false);
        assert.equal(mock.started.length, 1);
        assert.equal(mock.started[0].toPhoneE164, '+919876543210');
        assert.equal(mock.started[0].channel, 'sms');
      },
    );

    // 2. CORRECT OTP APPROVAL & SINGLE-USE CHALLENGE
    await runCase(
      'Correct OTP',
      'Approves only when Twilio Verify returns status="approved", issues signed proof + attestation, and blocks replay',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const validMap = new Map<string, string>([['+919876500101', '739104']]);
        const mock = createMockTwilioVerifyTransport({ validCodeByPhone: validMap });
        const t0 = 1_750_000_000_000;

        const sent = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500101',
          clientIp: '10.1.0.2',
          purpose: 'registration',
          role: 'worker',
          boundUid: 'uid_worker_101',
          nowMs: t0,
          transport: mock.transport,
        });
        assert.equal(sent.ok, true);

        const approved = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500101',
          code: '739104',
          challengeId: sent.challengeId,
          clientIp: '10.1.0.2',
          purpose: 'registration',
          role: 'worker',
          boundUid: 'uid_worker_101',
          nowMs: t0 + 5_000,
          transport: mock.transport,
        });
        assert.equal(approved.verified, true);
        assert.equal(approved.status, 'approved');
        assert.equal(approved.phoneE164, '+919876500101');
        assert.match(approved.verificationToken, /^pvtok_[a-f0-9]{24}\.[a-f0-9]{40}$/);
        assert.match(approved.attestationHash, /^bbpv_[a-f0-9]{48}$/);

        // Replay of already-approved challenge must be rejected (409 OTP_ALREADY_USED)
        const replay = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500101',
          code: '739104',
          challengeId: sent.challengeId,
          clientIp: '10.1.0.2',
          purpose: 'registration',
          role: 'worker',
          boundUid: 'uid_worker_101',
          nowMs: t0 + 6_000,
          transport: mock.transport,
        });
        assert.equal(replay.verified, false);
        assert.equal(replay.statusCode, 409);
        assert.equal(replay.codeError, 'OTP_ALREADY_USED');
      },
    );

    // 3. INCORRECT OTP
    await runCase(
      'Incorrect OTP',
      'Rejects incorrect 6-digit code when Twilio Verify returns status="pending" with remainingAttempts',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const validMap = new Map<string, string>([['+919876500102', '482913']]);
        const mock = createMockTwilioVerifyTransport({ validCodeByPhone: validMap });
        const t0 = 1_750_000_100_000;

        const sent = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500102',
          clientIp: '10.1.0.3',
          nowMs: t0,
          transport: mock.transport,
        });
        assert.equal(sent.ok, true);

        const badFormat = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500102',
          code: '12ab',
          challengeId: sent.challengeId,
          clientIp: '10.1.0.3',
          nowMs: t0 + 1_000,
          transport: mock.transport,
        });
        assert.equal(badFormat.verified, false);
        assert.equal(badFormat.statusCode, 400);
        assert.equal(badFormat.codeError, 'INVALID_OTP_FORMAT');

        const wrong = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500102',
          code: '000000',
          challengeId: sent.challengeId,
          clientIp: '10.1.0.3',
          nowMs: t0 + 2_000,
          transport: mock.transport,
        });
        assert.equal(wrong.verified, false);
        assert.equal(wrong.statusCode, 400);
        assert.equal(wrong.codeError, 'INVALID_OTP');
        assert.equal(wrong.remainingAttempts, 4);
        assert.equal('verificationToken' in wrong, false);
        assert.equal('attestationHash' in wrong, false);
      },
    );

    // 4. EXPIRED OTP (Twilio 404/20404, Twilio status="expired", and server-side challenge TTL)
    await runCase(
      'Expired OTP',
      'Handles Twilio 404/20404, Twilio status="expired", and server challenge TTL expiry as 410 OTP_EXPIRED',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const t0 = 1_750_000_200_000;

        // Case 4a: Twilio Verify returns HTTP 404 / code 20404 (expired or consumed on Twilio side)
        const mock404 = createMockTwilioVerifyTransport({
          forceCheckResponse: {
            ok: false,
            httpStatus: 404,
            twilioCode: 20404,
            errorMessage: 'Verification not found or expired',
          },
        });
        const s1 = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500103',
          clientIp: '10.1.0.4',
          nowMs: t0,
          transport: mock404.transport,
        });
        assert.equal(s1.ok, true);
        const r404 = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500103',
          code: '482913',
          challengeId: s1.challengeId,
          clientIp: '10.1.0.4',
          nowMs: t0 + 2_000,
          transport: mock404.transport,
        });
        assert.equal(r404.verified, false);
        assert.equal(r404.statusCode, 410);
        assert.equal(r404.codeError, 'OTP_EXPIRED');

        // Case 4b: Twilio returns status: "expired"
        const mockExpiredStatus = createMockTwilioVerifyTransport({
          forceCheckResponse: {
            ok: true,
            httpStatus: 200,
            status: 'expired',
            valid: false,
          },
        });
        const s2 = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500104',
          clientIp: '10.1.0.4',
          nowMs: t0,
          transport: mockExpiredStatus.transport,
        });
        assert.equal(s2.ok, true);
        const rExpStatus = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500104',
          code: '482913',
          challengeId: s2.challengeId,
          clientIp: '10.1.0.4',
          nowMs: t0 + 2_000,
          transport: mockExpiredStatus.transport,
        });
        assert.equal(rExpStatus.verified, false);
        assert.equal(rExpStatus.statusCode, 410);
        assert.equal(rExpStatus.codeError, 'OTP_EXPIRED');

        // Case 4c: Server challenge expires after 10 minutes
        const mockNormal = createMockTwilioVerifyTransport();
        const s3 = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500105',
          clientIp: '10.1.0.4',
          nowMs: t0,
          transport: mockNormal.transport,
        });
        assert.equal(s3.ok, true);
        const rTtl = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500105',
          code: '482913',
          challengeId: s3.challengeId,
          clientIp: '10.1.0.4',
          nowMs: t0 + 11 * 60 * 1000,
          transport: mockNormal.transport,
        });
        assert.equal(rTtl.verified, false);
        assert.equal(rTtl.statusCode, 410);
        assert.equal(rTtl.codeError, 'OTP_EXPIRED');
        assert.equal(mockNormal.checked.length, 0);
      },
    );

    // 5. IMMEDIATE RESEND OTP & SUPERSEDING (NO APPLICATION COOLDOWN)
    await runCase(
      'Resend OTP',
      'Allows immediate resend with zero cooldown and supersedes prior challenge',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const validMap = new Map<string, string>([['+919876500106', '551928']]);
        const mock = createMockTwilioVerifyTransport({ validCodeByPhone: validMap });
        const t0 = 1_750_000_300_000;

        const first = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500106',
          clientIp: '10.1.0.5',
          nowMs: t0,
          transport: mock.transport,
        });
        assert.equal(first.ok, true);
        assert.equal(first.resendAfterSeconds, 0);

        const second = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500106',
          clientIp: '10.1.0.5',
          nowMs: t0 + 50,
          transport: mock.transport,
        });
        assert.equal(second.ok, true);
        assert.equal(second.resendAfterSeconds, 0);
        assert.notEqual(second.challengeId, first.challengeId);

        const oldChallengeCheck = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500106',
          code: '551928',
          challengeId: first.challengeId,
          clientIp: '10.1.0.5',
          nowMs: t0 + 1_000,
          transport: mock.transport,
        });
        assert.equal(oldChallengeCheck.verified, false);
        assert.equal(oldChallengeCheck.statusCode, 410);
        assert.equal(oldChallengeCheck.codeError, 'OTP_SUPERSEDED');

        const newChallengeCheck = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500106',
          code: '551928',
          challengeId: second.challengeId,
          clientIp: '10.1.0.5',
          nowMs: t0 + 2_000,
          transport: mock.transport,
        });
        assert.equal(newChallengeCheck.verified, true);
      },
    );

    // 6. SLIDING-WINDOW RATE LIMITS, PROVIDER REJECTION PASSTHROUGH & VERIFICATION ATTEMPT LIMITS
    await runCase(
      'Rate Limiting',
      'Allows 5 immediate sends (zero cooldown), enforces 6th send RATE_LIMITED, surfaces Twilio 429 errors, and enforces verify limits',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const validMap = new Map<string, string>([
          ['+919876500107', '482913'],
          ['+919876500108', '482913'],
          ['+919876500109', '482913'],
        ]);
        const mock = createMockTwilioVerifyTransport({ validCodeByPhone: validMap });
        const t0 = 1_750_000_400_000;

        // 5 immediate sends (50ms apart, zero cooldown) succeed; 6th in window blocked by RATE_LIMITED
        for (let i = 0; i < 5; i++) {
          const r = await sendTwilioVerifyOtp({
            phoneRaw: '+919876500107',
            clientIp: '10.1.0.6',
            nowMs: t0 + i * 50,
            transport: mock.transport,
          });
          assert.equal(r.ok, true);
        }
        const sixthSend = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500107',
          clientIp: '10.1.0.6',
          nowMs: t0 + 300,
          transport: mock.transport,
        });
        assert.equal(sixthSend.ok, false);
        assert.equal(sixthSend.statusCode, 429);
        assert.equal(sixthSend.codeError, 'RATE_LIMITED');

        // If Twilio itself rejects due to provider security limits (HTTP 429 / 60203), surface actual error
        const providerBlockedMock = createMockTwilioVerifyTransport({
          forceStartError: {
            ok: false,
            httpStatus: 429,
            twilioCode: 60203,
            errorMessage: 'Twilio: Max send attempts reached for this destination.',
          },
        });
        const providerRejected = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500199',
          clientIp: '10.1.0.9',
          nowMs: t0 + 500,
          transport: providerBlockedMock.transport,
        });
        assert.equal(providerRejected.ok, false);
        assert.equal(providerRejected.statusCode, 429);
        assert.equal(providerRejected.codeError, 'TWILIO_RATE_LIMITED');
        assert.equal(
          providerRejected.error,
          'Twilio: Max send attempts reached for this destination.',
        );

        // 5 wrong attempts lock the challenge even if the 6th uses the right code
        const sLock = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500108',
          clientIp: '10.1.0.7',
          nowMs: t0,
          transport: mock.transport,
        });
        assert.equal(sLock.ok, true);

        for (let attempt = 1; attempt <= 5; attempt++) {
          const fail = await checkTwilioVerifyOtp({
            phoneRaw: '+919876500108',
            code: '111111',
            challengeId: sLock.challengeId,
            clientIp: '10.1.0.7',
            nowMs: t0 + attempt * 1_000,
            transport: mock.transport,
          });
          assert.equal(fail.verified, false);
          assert.equal(fail.statusCode, attempt === 5 ? 429 : 400);
          assert.equal(fail.codeError, attempt === 5 ? 'MAX_ATTEMPTS_EXCEEDED' : 'INVALID_OTP');
        }

        const afterLock = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500108',
          code: '482913',
          challengeId: sLock.challengeId,
          clientIp: '10.1.0.7',
          nowMs: t0 + 7_000,
          transport: mock.transport,
        });
        assert.equal(afterLock.verified, false);
        assert.equal(afterLock.statusCode, 429);
        assert.equal(afterLock.codeError, 'MAX_ATTEMPTS_EXCEEDED');

        // 10 checks per phone window -> 11th blocked by RATE_LIMITED
        for (let i = 0; i < 10; i++) {
          await checkTwilioVerifyOtp({
            phoneRaw: '+919876500109',
            code: '222222',
            clientIp: '10.1.0.8',
            nowMs: t0 + i * 1_000,
            transport: mock.transport,
          });
        }
        const eleventhCheck = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500109',
          code: '482913',
          clientIp: '10.1.0.8',
          nowMs: t0 + 12_000,
          transport: mock.transport,
        });
        assert.equal(eleventhCheck.verified, false);
        assert.equal(eleventhCheck.statusCode, 429);
        assert.equal(eleventhCheck.codeError, 'RATE_LIMITED');
      },
    );

    // 7. WORKER REGISTRATION END-TO-END
    await runCase(
      'Worker Registration',
      'Completes Worker registration proof once, blocks missing token (403), phone tamper (400), and replay (409)',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const validMap = new Map<string, string>([['+919876500201', '918273']]);
        const mock = createMockTwilioVerifyTransport({ validCodeByPhone: validMap });
        const t0 = 1_750_000_500_000;

        // Unverified attempt without token is blocked
        const unverified = consumeRegistrationPhoneProof({
          uid: 'uid_worker_reg_1',
          phoneRaw: '+919876500201',
          role: 'worker',
          nowMs: t0,
        });
        assert.equal(unverified.trusted, false);
        assert.equal(unverified.statusCode, 403);
        assert.equal(unverified.codeError, 'PHONE_VERIFICATION_REQUIRED');

        // Send & approve via Twilio Verify
        const sent = await sendTwilioVerifyOtp({
          phoneRaw: '9876500201',
          clientIp: '10.1.0.9',
          purpose: 'registration',
          role: 'worker',
          boundUid: 'uid_worker_reg_1',
          nowMs: t0,
          transport: mock.transport,
        });
        assert.equal(sent.ok, true);

        const approved = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500201',
          code: '918273',
          challengeId: sent.challengeId,
          clientIp: '10.1.0.9',
          purpose: 'registration',
          role: 'worker',
          boundUid: 'uid_worker_reg_1',
          nowMs: t0 + 3_000,
          transport: mock.transport,
        });
        assert.equal(approved.verified, true);

        // Tampered phone rejected (400 PHONE_MISMATCH)
        const tamperedPhone = consumeRegistrationPhoneProof({
          uid: 'uid_worker_reg_1',
          phoneRaw: '+919876599999',
          role: 'worker',
          verificationToken: approved.verificationToken,
          nowMs: t0 + 4_000,
        });
        assert.equal(tamperedPhone.trusted, false);
        assert.equal(tamperedPhone.statusCode, 400);
        assert.equal(tamperedPhone.codeError, 'PHONE_MISMATCH');

        // Valid Worker registration succeeds once
        const consumed = consumeRegistrationPhoneProof({
          uid: 'uid_worker_reg_1',
          phoneRaw: '+919876500201',
          role: 'worker',
          verificationToken: approved.verificationToken,
          nowMs: t0 + 5_000,
        });
        assert.equal(consumed.trusted, true);
        assert.equal(consumed.source, 'twilio_verify');
        assert.equal(consumed.phoneVerified, true);
        assert.match(consumed.phoneVerificationAttestation, /^bbpv_[a-f0-9]{48}$/);

        // Replay blocked (409 PROOF_ALREADY_USED)
        const replay = consumeRegistrationPhoneProof({
          uid: 'uid_worker_reg_1',
          phoneRaw: '+919876500201',
          role: 'worker',
          verificationToken: approved.verificationToken,
          nowMs: t0 + 6_000,
        });
        assert.equal(replay.trusted, false);
        assert.equal(replay.statusCode, 409);
        assert.equal(replay.codeError, 'PROOF_ALREADY_USED');

        // Matching Firebase Phone Auth session also receives trusted server attestation
        const fbAuthTrusted = consumeRegistrationPhoneProof({
          uid: 'uid_worker_fb_phone',
          phoneRaw: '+919876500202',
          role: 'worker',
          firebaseAuthPhoneNumber: '+919876500202',
          nowMs: t0 + 7_000,
        });
        assert.equal(fbAuthTrusted.trusted, true);
        assert.equal(fbAuthTrusted.source, 'firebase_phone_auth');
        assert.match(fbAuthTrusted.phoneVerificationAttestation, /^bbpv_[a-f0-9]{48}$/);
      },
    );

    // 8. CONTRACTOR REGISTRATION END-TO-END (Role & UID Binding)
    await runCase(
      'Contractor Registration',
      'Completes Contractor registration proof and enforces strict role binding (400 ROLE_MISMATCH) & UID binding (403 USER_MISMATCH)',
      async () => {
        _resetTwilioVerifyServiceForTests();
        const validMap = new Map<string, string>([['+919876500301', '739104']]);
        const mock = createMockTwilioVerifyTransport({ validCodeByPhone: validMap });
        const t0 = 1_750_000_600_000;

        const sent = await sendTwilioVerifyOtp({
          phoneRaw: '+91 98765-00301',
          clientIp: '10.1.0.10',
          purpose: 'registration',
          role: 'contractor',
          boundUid: 'uid_contractor_reg_1',
          nowMs: t0,
          transport: mock.transport,
        });
        assert.equal(sent.ok, true);

        const approved = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500301',
          code: '739104',
          challengeId: sent.challengeId,
          clientIp: '10.1.0.10',
          purpose: 'registration',
          role: 'contractor',
          boundUid: 'uid_contractor_reg_1',
          nowMs: t0 + 2_000,
          transport: mock.transport,
        });
        assert.equal(approved.verified, true);

        // Role mismatch blocked (worker trying to use contractor proof)
        const wrongRole = consumeRegistrationPhoneProof({
          uid: 'uid_contractor_reg_1',
          phoneRaw: '+919876500301',
          role: 'worker',
          verificationToken: approved.verificationToken,
          nowMs: t0 + 3_000,
        });
        assert.equal(wrongRole.trusted, false);
        assert.equal(wrongRole.statusCode, 400);
        assert.equal(wrongRole.codeError, 'ROLE_MISMATCH');

        // Different user UID blocked (403 USER_MISMATCH)
        const wrongUser = consumeRegistrationPhoneProof({
          uid: 'uid_attacker_999',
          phoneRaw: '+919876500301',
          role: 'contractor',
          verificationToken: approved.verificationToken,
          nowMs: t0 + 4_000,
        });
        assert.equal(wrongUser.trusted, false);
        assert.equal(wrongUser.statusCode, 403);
        assert.equal(wrongUser.codeError, 'USER_MISMATCH');

        // Legitimate Contractor registration succeeds
        const ok = consumeRegistrationPhoneProof({
          uid: 'uid_contractor_reg_1',
          phoneRaw: '+919876500301',
          role: 'contractor',
          verificationToken: approved.verificationToken,
          nowMs: t0 + 5_000,
        });
        assert.equal(ok.trusted, true);
        assert.equal(ok.phoneVerified, true);
        assert.match(ok.phoneVerificationAttestation, /^bbpv_[a-f0-9]{48}$/);
      },
    );

    // 9. BACKEND VERIFICATION FAILURE, HTTP ENDPOINTS & ZERO SECRET/OTP LEAKAGE
    await runCase(
      'Backend Failure & HTTP Security',
      'Returns 503 when unconfigured, 502 on Twilio outage, 401 on protected registration gate, and leaks zero secrets or OTPs',
      async () => {
        _resetTwilioVerifyServiceForTests();

        // Missing server credentials -> honest 503 TWILIO_VERIFY_NOT_CONFIGURED
        const unconfiguredSend = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500401',
          clientIp: '10.1.0.11',
        });
        assert.equal(unconfiguredSend.ok, false);
        assert.equal(unconfiguredSend.statusCode, 503);
        assert.equal(unconfiguredSend.codeError, 'TWILIO_VERIFY_NOT_CONFIGURED');

        const unconfiguredCheck = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500401',
          code: '482913',
          clientIp: '10.1.0.11',
        });
        assert.equal(unconfiguredCheck.verified, false);
        assert.equal(unconfiguredCheck.statusCode, 503);
        assert.equal(unconfiguredCheck.codeError, 'TWILIO_VERIFY_NOT_CONFIGURED');

        // Upstream Twilio outage -> 502 TWILIO_VERIFY_SEND_FAILED / TWILIO_VERIFY_CHECK_FAILED
        const outageMock = createMockTwilioVerifyTransport({
          forceStartError: {
            ok: false,
            httpStatus: 502,
            errorMessage: 'Unable to reach Twilio Verify API.',
          },
          forceCheckResponse: {
            ok: false,
            httpStatus: 502,
            errorMessage: 'Unable to reach Twilio Verify API to verify code.',
          },
        });
        const sendFail = await sendTwilioVerifyOtp({
          phoneRaw: '+919876500402',
          clientIp: '10.1.0.12',
          transport: outageMock.transport,
        });
        assert.equal(sendFail.ok, false);
        assert.equal(sendFail.statusCode, 502);
        assert.equal(sendFail.codeError, 'TWILIO_VERIFY_SEND_FAILED');

        const checkFail = await checkTwilioVerifyOtp({
          phoneRaw: '+919876500402',
          code: '482913',
          clientIp: '10.1.0.12',
          transport: outageMock.transport,
        });
        assert.equal(checkFail.verified, false);
        assert.equal(checkFail.statusCode, 502);
        assert.equal(checkFail.codeError, 'TWILIO_VERIFY_CHECK_FAILED');

        // Real HTTP endpoints
        const rSendInvalid = await fetch(`${server.baseUrl}/api/verify-otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: 'bad' }),
        });
        assert.equal(rSendInvalid.status, 400);

        const rSendUnconf = await fetch(`${server.baseUrl}/api/verify-otp/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+919876500403', role: 'worker' }),
        });
        assert.equal(rSendUnconf.status, 503);
        const sendBody = (await rSendUnconf.json()) as Record<string, unknown>;
        assert.equal(sendBody.code, 'TWILIO_VERIFY_NOT_CONFIGURED');

        const rCheckBadCode = await fetch(`${server.baseUrl}/api/verify-otp/check`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+919876500403', code: '123' }),
        });
        assert.equal(rCheckBadCode.status, 400);

        // Protected registration gate must reject unauthenticated calls with 401
        const rRegNoAuth = await fetch(
          `${server.baseUrl}/api/auth/registration/complete-phone-verification`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: '+919876500403', role: 'worker' }),
          },
        );
        assert.equal(rRegNoAuth.status, 401);

        // Public config-status exposes safe boolean twilioVerifyConfigured & zero secrets
        const rCfg = await fetch(`${server.baseUrl}/api/system/config-status`);
        assert.equal(rCfg.status, 200);
        const cfgText = await rCfg.text();
        assert.equal(cfgText.includes('TWILIO_AUTH_TOKEN'), false);
        assert.equal(cfgText.includes('TWILIO_ACCOUNT_SID'), false);
        assert.equal(cfgText.includes('TWILIO_VERIFY_SERVICE_SID'), false);
        const cfgJson = JSON.parse(cfgText) as Record<string, unknown>;
        assert.equal(typeof cfgJson.twilioVerifyConfigured, 'boolean');

        // Zero OTP codes leaked into server console logs
        const joinedLogs = capturedLogs.join('\n');
        for (const code of testCodesUsed) {
          assert.equal(joinedLogs.includes(code), false, 'OTP code leaked into server logs!');
        }
      },
    );
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
    _resetTwilioVerifyServiceForTests();
    await server.close();
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${passed}/${results.length} Twilio Verify tests passed (${failed} failed).`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
