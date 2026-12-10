import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { apiRouter } from '../src/routes/api.ts';
import {
  _resetLoginOtpServiceForTests,
  evaluateLoginOtpSendThrottle,
  evaluateLoginOtpVerifyGuard,
  issueServerLoginOtp,
  verifyServerLoginOtp,
} from '../src/services/loginOtpService.ts';
import {
  _resetOtpServiceForTests,
  generateWorkConfirmationOtp,
  listAgnesOtpVerificationEventsForUser,
  listPendingAttendanceOtpsForUser,
  verifyWorkConfirmationOtp,
} from '../src/services/otpService.ts';
import type { AuthoritativeAttendanceDoc } from '../src/services/firestoreRest.ts';
import type { OtpDeliveryAdapter } from '../src/services/smsService.ts';

interface TestResult {
  suite: 'Login OTP' | 'Attendance OTP';
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function runCase(suite: 'Login OTP' | 'Attendance OTP', name: string, fn: () => Promise<void> | void) {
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

function createMockSmsInbox() {
  const sent: Array<{ toPhoneE164: string; purpose: 'login' | 'attendance'; code: string }> = [];
  const adapter: OtpDeliveryAdapter = async (params) => {
    sent.push({
      toPhoneE164: params.toPhoneE164,
      purpose: params.purpose,
      code: params.code,
    });
    return {
      delivered: true,
      channel: 'custom_adapter',
      messageId: `test_msg_${sent.length}`,
    };
  };
  return { sent, adapter };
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
  // Capture console logs across the entire run to assert zero OTP leakage in server logs
  const capturedLogs: string[] = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  const allIssuedCodes: string[] = [];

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
    console.log('\n=== SUITE A: LOGIN OTP (INDEPENDENT TESTS) ===');

    await runCase('Login OTP', 'Rejects malformed phone numbers with 400 INVALID_PHONE', () => {
      _resetLoginOtpServiceForTests();
      const res = evaluateLoginOtpSendThrottle({ phoneRaw: '1234', clientIp: '10.0.0.1' });
      assert.equal(res.ok, false);
      assert.equal(res.statusCode, 400);
      assert.equal(res.codeError, 'INVALID_PHONE');
    });

    await runCase(
      'Login OTP',
      'Returns 503 SMS_PROVIDER_NOT_CONFIGURED when SMS provider is absent (zero OTP leak)',
      async () => {
        _resetLoginOtpServiceForTests();
        const res = await issueServerLoginOtp({
          phoneRaw: '+919876543210',
          clientIp: '10.0.0.2',
        });
        assert.equal(res.ok, false);
        assert.equal(res.statusCode, 503);
        assert.equal(res.codeError, 'SMS_PROVIDER_NOT_CONFIGURED');
        assert.equal('code' in res, false);
      },
    );

    await runCase(
      'Login OTP',
      'Generates 6-digit OTP out-of-band, never exposes code in payload, verifies once & blocks replay',
      async () => {
        _resetLoginOtpServiceForTests();
        const inbox = createMockSmsInbox();
        const t0 = 1_700_000_000_000;

        const issued = await issueServerLoginOtp({
          phoneRaw: '+91 98765 43210',
          clientIp: '10.0.0.3',
          nowMs: t0,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(issued.ok, true);
        assert.equal(inbox.sent.length, 1);
        const deliveredCode = inbox.sent[0].code;
        allIssuedCodes.push(deliveredCode);
        assert.match(deliveredCode, /^\d{6}$/);
        assert.equal('code' in issued, false);
        assert.equal(JSON.stringify(issued).includes(deliveredCode), false);

        // Wrong phone rejected
        const wrongPhone = verifyServerLoginOtp({
          sessionId: issued.sessionId,
          phoneRaw: '+919999988888',
          code: deliveredCode,
          clientIp: '10.0.0.3',
          nowMs: t0 + 1000,
        });
        assert.equal(wrongPhone.verified, false);
        assert.equal(wrongPhone.statusCode, 400);

        // Correct phone + code succeeds
        const ok = verifyServerLoginOtp({
          sessionId: issued.sessionId,
          phoneRaw: '+919876543210',
          code: deliveredCode,
          clientIp: '10.0.0.3',
          nowMs: t0 + 2000,
        });
        assert.equal(ok.verified, true);
        assert.match(ok.verificationProof, /^bblogin_[a-f0-9]{48}$/);

        // Immediate replay blocked (single-use)
        const replay = verifyServerLoginOtp({
          sessionId: issued.sessionId,
          phoneRaw: '+919876543210',
          code: deliveredCode,
          clientIp: '10.0.0.3',
          nowMs: t0 + 3000,
        });
        assert.equal(replay.verified, false);
        assert.equal(replay.statusCode, 409);
        assert.equal(replay.codeError, 'OTP_ALREADY_USED');
      },
    );

    await runCase(
      'Login OTP',
      'Allows immediate OTP resend with zero cooldown and supersedes prior active OTP',
      async () => {
        _resetLoginOtpServiceForTests();
        const inbox = createMockSmsInbox();
        const t0 = 1_700_000_000_000;

        const first = await issueServerLoginOtp({
          phoneRaw: '+919876500001',
          clientIp: '10.0.0.4',
          nowMs: t0,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(first.ok, true);
        assert.equal(first.resendAfterSeconds, 0);
        const firstCode = inbox.sent[0].code;
        allIssuedCodes.push(firstCode);

        // Immediate resend succeeds with zero delay and supersedes first OTP
        const second = await issueServerLoginOtp({
          phoneRaw: '+919876500001',
          clientIp: '10.0.0.4',
          nowMs: t0 + 100,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(second.ok, true);
        assert.equal(second.resendAfterSeconds, 0);
        const secondCode = inbox.sent[1].code;
        allIssuedCodes.push(secondCode);

        const oldVerify = verifyServerLoginOtp({
          sessionId: first.sessionId,
          phoneRaw: '+919876500001',
          code: firstCode,
          clientIp: '10.0.0.4',
          nowMs: t0 + 500,
        });
        assert.equal(oldVerify.verified, false);
        assert.equal(oldVerify.statusCode, 410);
        assert.equal(oldVerify.codeError, 'OTP_SUPERSEDED');

        const newVerify = verifyServerLoginOtp({
          sessionId: second.sessionId,
          phoneRaw: '+919876500001',
          code: secondCode,
          clientIp: '10.0.0.4',
          nowMs: t0 + 1_000,
        });
        assert.equal(newVerify.verified, true);
      },
    );

    await runCase('Login OTP', 'Enforces expiry (410 OTP_EXPIRED)', async () => {
      _resetLoginOtpServiceForTests();
      const inbox = createMockSmsInbox();
      const t0 = 1_700_000_000_000;

      const issued = await issueServerLoginOtp({
        phoneRaw: '+919876500002',
        clientIp: '10.0.0.5',
        ttlMs: 60_000,
        nowMs: t0,
        deliveryAdapter: inbox.adapter,
      });
      assert.equal(issued.ok, true);
      allIssuedCodes.push(inbox.sent[0].code);

      const expired = verifyServerLoginOtp({
        sessionId: issued.sessionId,
        phoneRaw: '+919876500002',
        code: inbox.sent[0].code,
        clientIp: '10.0.0.5',
        nowMs: t0 + 61_000,
      });
      assert.equal(expired.verified, false);
      assert.equal(expired.statusCode, 410);
      assert.equal(expired.codeError, 'OTP_EXPIRED');
    });

    await runCase('Login OTP', 'Locks OTP after 5 wrong attempts (429 MAX_ATTEMPTS_EXCEEDED)', async () => {
      _resetLoginOtpServiceForTests();
      const inbox = createMockSmsInbox();
      const t0 = 1_700_000_000_000;

      const issued = await issueServerLoginOtp({
        phoneRaw: '+919876500003',
        clientIp: '10.0.0.6',
        nowMs: t0,
        deliveryAdapter: inbox.adapter,
      });
      assert.equal(issued.ok, true);
      const validCode = inbox.sent[0].code;
      allIssuedCodes.push(validCode);
      const wrongCode = validCode === '000000' ? '111111' : '000000';

      for (let i = 1; i <= 5; i++) {
        const r = verifyServerLoginOtp({
          sessionId: issued.sessionId,
          phoneRaw: '+919876500003',
          code: wrongCode,
          clientIp: '10.0.0.6',
          nowMs: t0 + i * 1000,
        });
        assert.equal(r.verified, false);
        assert.equal(r.statusCode, i === 5 ? 429 : 400);
      }

      // Even the valid code must be rejected after lockout
      const afterLock = verifyServerLoginOtp({
        sessionId: issued.sessionId,
        phoneRaw: '+919876500003',
        code: validCode,
        clientIp: '10.0.0.6',
        nowMs: t0 + 7000,
      });
      assert.equal(afterLock.verified, false);
      assert.equal(afterLock.statusCode, 429);
      assert.equal(afterLock.codeError, 'MAX_ATTEMPTS_EXCEEDED');
    });

    await runCase('Login OTP', 'Allows immediate resends with zero cooldown while enforcing sliding-window send & verify rate limits', () => {
      _resetLoginOtpServiceForTests();
      const t0 = 1_700_000_000_000;
      for (let i = 0; i < 5; i++) {
        const ok = evaluateLoginOtpSendThrottle({
          phoneRaw: '+919876500004',
          clientIp: '10.0.0.7',
          nowMs: t0 + i * 100,
        });
        assert.equal(ok.ok, true);
        assert.equal(ok.resendAfterSeconds, 0);
      }
      const blockedSend = evaluateLoginOtpSendThrottle({
        phoneRaw: '+919876500004',
        clientIp: '10.0.0.7',
        nowMs: t0 + 600,
      });
      assert.equal(blockedSend.ok, false);
      assert.equal(blockedSend.statusCode, 429);
      assert.equal(blockedSend.codeError, 'RATE_LIMITED');

      for (let i = 0; i < 10; i++) {
        const okV = evaluateLoginOtpVerifyGuard({
          phoneRaw: '+919876500005',
          clientIp: '10.0.0.8',
          nowMs: t0 + i * 1000,
        });
        assert.equal(okV.ok, true);
      }
      const blockedVerify = evaluateLoginOtpVerifyGuard({
        phoneRaw: '+919876500005',
        clientIp: '10.0.0.8',
        nowMs: t0 + 12_000,
      });
      assert.equal(blockedVerify.ok, false);
      assert.equal(blockedVerify.statusCode, 429);
    });

    await runCase('Login OTP', 'HTTP routes allow immediate consecutive preflight requests & honest 503 on unconfigured send', async () => {
      _resetLoginOtpServiceForTests();
      const r1 = await fetch(`${server.baseUrl}/api/auth/login-otp/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+919811122233' }),
      });
      assert.equal(r1.status, 200);
      const j1 = (await r1.json()) as Record<string, unknown>;
      assert.equal(j1.ok, true);
      assert.equal(j1.maskedPhone, '********2233');
      assert.equal(j1.resendAfterSeconds, 0);

      const r2 = await fetch(`${server.baseUrl}/api/auth/login-otp/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+919811122233' }),
      });
      assert.equal(r2.status, 200);

      const r3 = await fetch(`${server.baseUrl}/api/auth/login-otp/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+919811122244' }),
      });
      assert.equal(r3.status, 503);
      const j3 = (await r3.json()) as Record<string, unknown>;
      assert.equal(j3.code, 'SMS_PROVIDER_NOT_CONFIGURED');
      assert.equal('code' in j3 && /^\d{6}$/.test(String(j3.code)), false);
    });

    console.log('\n=== SUITE B: ATTENDANCE OTP (INDEPENDENT TESTS) ===');

    const baseAuthDoc: AuthoritativeAttendanceDoc = {
      id: 'att_asgn01_2026-12-08',
      projectId: 'proj_horizon_01',
      projectName: 'CodeRED Horizon Tower',
      assignmentId: 'asgn_01',
      builderId: 'uid_builder_1',
      contractorId: 'uid_contractor_1',
      workerId: 'uid_worker_1',
      workerName: 'Ramesh Kumar',
      dateKey: '2026-12-08',
      shiftType: 'Full Day',
      wageEarnedInr: 850,
      status: 'Marked',
      workerAcknowledged: false,
      otpVerified: false,
      locked: false,
    };

    await runCase('Attendance OTP', 'Rejects missing bindings and invalid phone numbers', async () => {
      _resetOtpServiceForTests();
      const missingBind = await generateWorkConfirmationOtp({
        workEventId: baseAuthDoc.id,
        workerId: baseAuthDoc.workerId,
        assignmentId: '',
        projectId: baseAuthDoc.projectId,
        dateKey: baseAuthDoc.dateKey,
        recipientPhone: '+919876543210',
        issuedByUid: baseAuthDoc.contractorId,
      });
      assert.equal(missingBind.ok, false);
      assert.equal(missingBind.statusCode, 400);
      assert.equal(missingBind.codeError, 'INVALID_BINDING');

      const badPhone = await generateWorkConfirmationOtp({
        workEventId: baseAuthDoc.id,
        workerId: baseAuthDoc.workerId,
        assignmentId: baseAuthDoc.assignmentId,
        projectId: baseAuthDoc.projectId,
        dateKey: baseAuthDoc.dateKey,
        recipientPhone: 'not-a-phone',
        issuedByUid: baseAuthDoc.contractorId,
        authoritativeAttendance: baseAuthDoc,
      });
      assert.equal(badPhone.ok, false);
      assert.equal(badPhone.statusCode, 400);
      assert.equal(badPhone.codeError, 'MISSING_WORKER_PHONE');
    });

    await runCase(
      'Attendance OTP',
      'Enforces authoritative Firestore binding checks, issuer authorization & finalized lock check',
      async () => {
        _resetOtpServiceForTests();
        const inbox = createMockSmsInbox();

        // Binding mismatch
        const mismatch = await generateWorkConfirmationOtp({
          workEventId: baseAuthDoc.id,
          workerId: baseAuthDoc.workerId,
          assignmentId: 'asgn_TAMPERED',
          projectId: baseAuthDoc.projectId,
          dateKey: baseAuthDoc.dateKey,
          recipientPhone: '+919876543210',
          issuedByUid: baseAuthDoc.contractorId,
          authoritativeAttendance: baseAuthDoc,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(mismatch.ok, false);
        assert.equal(mismatch.statusCode, 400);
        assert.equal(mismatch.codeError, 'BINDING_MISMATCH');

        // Unauthorized outsider issuer
        const outsider = await generateWorkConfirmationOtp({
          workEventId: baseAuthDoc.id,
          workerId: baseAuthDoc.workerId,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          dateKey: baseAuthDoc.dateKey,
          recipientPhone: '+919876543210',
          issuedByUid: 'uid_random_outsider',
          authoritativeAttendance: baseAuthDoc,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(outsider.ok, false);
        assert.equal(outsider.statusCode, 403);
        assert.equal(outsider.codeError, 'FORBIDDEN');

        // Finalized/locked attendance rejected
        const finalized = await generateWorkConfirmationOtp({
          workEventId: baseAuthDoc.id,
          workerId: baseAuthDoc.workerId,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          dateKey: baseAuthDoc.dateKey,
          recipientPhone: '+919876543210',
          issuedByUid: baseAuthDoc.contractorId,
          authoritativeAttendance: { ...baseAuthDoc, status: 'Verified', locked: true },
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(finalized.ok, false);
        assert.equal(finalized.statusCode, 409);
        assert.equal(finalized.codeError, 'DUPLICATE_ATTENDANCE');
        assert.equal(inbox.sent.length, 0);
      },
    );

    await runCase(
      'Attendance OTP',
      'Returns 503 SMS_PROVIDER_NOT_CONFIGURED when Twilio is unconfigured (never leaks OTP)',
      async () => {
        _resetOtpServiceForTests();
        const res = await generateWorkConfirmationOtp({
          workEventId: baseAuthDoc.id,
          workerId: baseAuthDoc.workerId,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          dateKey: baseAuthDoc.dateKey,
          recipientPhone: '+919876543210',
          issuedByUid: baseAuthDoc.contractorId,
          authoritativeAttendance: baseAuthDoc,
        });
        assert.equal(res.ok, false);
        assert.equal(res.statusCode, 503);
        assert.equal(res.codeError, 'SMS_PROVIDER_NOT_CONFIGURED');
        assert.equal('code' in res, false);
      },
    );

    await runCase(
      'Attendance OTP',
      'Enforces worker-only verification (blocks contractor/builder/other worker) & strict binding match',
      async () => {
        _resetOtpServiceForTests();
        const inbox = createMockSmsInbox();
        const t0 = Date.now();

        const gen = await generateWorkConfirmationOtp({
          workEventId: baseAuthDoc.id,
          workerId: baseAuthDoc.workerId,
          workerName: baseAuthDoc.workerName,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          projectName: baseAuthDoc.projectName,
          builderId: baseAuthDoc.builderId,
          contractorId: baseAuthDoc.contractorId,
          dateKey: baseAuthDoc.dateKey,
          recipientPhone: '+919876543210',
          issuedByUid: baseAuthDoc.contractorId,
          authoritativeAttendance: baseAuthDoc,
          nowMs: t0,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(gen.ok, true);
        const deliveredCode = inbox.sent[0].code;
        allIssuedCodes.push(deliveredCode);

        // Zero OTP exposure in generate response or pending list
        assert.equal('code' in gen, false);
        assert.equal(JSON.stringify(gen).includes(deliveredCode), false);
        const pending = listPendingAttendanceOtpsForUser(baseAuthDoc.workerId);
        assert.equal(pending.length, 1);
        assert.equal(JSON.stringify(pending).includes(deliveredCode), false);
        assert.equal('hash' in pending[0], false);
        assert.equal('salt' in pending[0], false);

        // Contractor self-verification MUST be blocked (403 FORBIDDEN)
        const contractorTry = verifyWorkConfirmationOtp({
          otpId: gen.otpId,
          code: deliveredCode,
          workEventId: baseAuthDoc.id,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          verifierUid: baseAuthDoc.contractorId,
          authoritativeAttendance: baseAuthDoc,
          nowMs: t0 + 1000,
        });
        assert.equal(contractorTry.verified, false);
        assert.equal(contractorTry.statusCode, 403);
        assert.equal(contractorTry.codeError, 'FORBIDDEN');

        // Builder self-verification MUST be blocked (403 FORBIDDEN)
        const builderTry = verifyWorkConfirmationOtp({
          otpId: gen.otpId,
          code: deliveredCode,
          workEventId: baseAuthDoc.id,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          verifierUid: baseAuthDoc.builderId,
          authoritativeAttendance: baseAuthDoc,
          nowMs: t0 + 2000,
        });
        assert.equal(builderTry.verified, false);
        assert.equal(builderTry.statusCode, 403);

        // Another worker MUST be blocked (403 FORBIDDEN)
        const otherWorkerTry = verifyWorkConfirmationOtp({
          otpId: gen.otpId,
          code: deliveredCode,
          workEventId: baseAuthDoc.id,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          verifierUid: 'uid_worker_OTHER',
          authoritativeAttendance: baseAuthDoc,
          nowMs: t0 + 3000,
        });
        assert.equal(otherWorkerTry.verified, false);
        assert.equal(otherWorkerTry.statusCode, 403);

        // Correct worker with wrong projectId MUST be rejected (400 BINDING_MISMATCH)
        const wrongSite = verifyWorkConfirmationOtp({
          otpId: gen.otpId,
          code: deliveredCode,
          workEventId: baseAuthDoc.id,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: 'proj_OTHER_SITE',
          verifierUid: baseAuthDoc.workerId,
          authoritativeAttendance: baseAuthDoc,
          nowMs: t0 + 4000,
        });
        assert.equal(wrongSite.verified, false);
        assert.equal(wrongSite.statusCode, 400);
        assert.equal(wrongSite.codeError, 'BINDING_MISMATCH');

        // Correct worker with exact bindings succeeds once
        const verified = verifyWorkConfirmationOtp({
          otpId: gen.otpId,
          code: deliveredCode,
          workEventId: baseAuthDoc.id,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          verifierUid: baseAuthDoc.workerId,
          authoritativeAttendance: baseAuthDoc,
          nowMs: t0 + 5000,
        });
        assert.equal(verified.verified, true);
        assert.match(verified.attestationHash, /^bbatt_[a-f0-9]{48}$/);
        assert.equal(listAgnesOtpVerificationEventsForUser(baseAuthDoc.workerId).length, 1);

        // Single-use replay blocked
        const replay = verifyWorkConfirmationOtp({
          otpId: gen.otpId,
          code: deliveredCode,
          workEventId: baseAuthDoc.id,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          verifierUid: baseAuthDoc.workerId,
          authoritativeAttendance: baseAuthDoc,
          nowMs: t0 + 6000,
        });
        assert.equal(replay.verified, false);
        assert.equal(replay.statusCode, 409);
        assert.equal(replay.codeError, 'OTP_ALREADY_USED');

        // Duplicate OTP generation for same (assignmentId, dateKey) blocked
        const dupGen = await generateWorkConfirmationOtp({
          workEventId: baseAuthDoc.id,
          workerId: baseAuthDoc.workerId,
          assignmentId: baseAuthDoc.assignmentId,
          projectId: baseAuthDoc.projectId,
          dateKey: baseAuthDoc.dateKey,
          recipientPhone: '+919876543210',
          issuedByUid: baseAuthDoc.contractorId,
          nowMs: t0 + 60_000,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(dupGen.ok, false);
        assert.equal(dupGen.statusCode, 409);
        assert.equal(dupGen.codeError, 'DUPLICATE_ATTENDANCE');
      },
    );

    await runCase(
      'Attendance OTP',
      'Allows immediate resend, supersedes prior OTP, enforces expiry and 5-attempt lockout without attesting',
      async () => {
        _resetOtpServiceForTests();
        const inbox = createMockSmsInbox();
        const t0 = 1_700_200_000_000;

        const g1 = await generateWorkConfirmationOtp({
          workEventId: 'att_shift_A',
          workerId: 'uid_worker_2',
          assignmentId: 'asgn_02',
          projectId: 'proj_02',
          dateKey: '2026-12-08',
          recipientPhone: '+919876511111',
          issuedByUid: 'uid_contractor_2',
          nowMs: t0,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(g1.ok, true);
        const c1 = inbox.sent[0].code;
        allIssuedCodes.push(c1);

        // Immediate resend succeeds with zero cooldown and supersedes g1
        const g2 = await generateWorkConfirmationOtp({
          workEventId: 'att_shift_A',
          workerId: 'uid_worker_2',
          assignmentId: 'asgn_02',
          projectId: 'proj_02',
          dateKey: '2026-12-08',
          recipientPhone: '+919876511111',
          issuedByUid: 'uid_contractor_2',
          ttlMs: 60_000,
          nowMs: t0 + 100,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(g2.ok, true);
        assert.equal(g2.resendAfterSeconds, 0);
        assert.equal(g2.supersededCount, 1);
        const c2 = inbox.sent[1].code;
        allIssuedCodes.push(c2);

        const vSuperseded = verifyWorkConfirmationOtp({
          otpId: g1.otpId,
          code: c1,
          workEventId: 'att_shift_A',
          assignmentId: 'asgn_02',
          projectId: 'proj_02',
          verifierUid: 'uid_worker_2',
          nowMs: t0 + 32_000,
        });
        assert.equal(vSuperseded.verified, false);
        assert.equal(vSuperseded.statusCode, 410);
        assert.equal(vSuperseded.codeError, 'OTP_SUPERSEDED');

        // Expiry check on g2
        const vExpired = verifyWorkConfirmationOtp({
          otpId: g2.otpId,
          code: c2,
          workEventId: 'att_shift_A',
          assignmentId: 'asgn_02',
          projectId: 'proj_02',
          verifierUid: 'uid_worker_2',
          nowMs: t0 + 31_000 + 61_000,
        });
        assert.equal(vExpired.verified, false);
        assert.equal(vExpired.statusCode, 410);
        assert.equal(vExpired.codeError, 'OTP_EXPIRED');
        assert.equal('attestationHash' in vExpired, false);

        // 5-attempt lockout on fresh shift
        const g3 = await generateWorkConfirmationOtp({
          workEventId: 'att_shift_B',
          workerId: 'uid_worker_3',
          assignmentId: 'asgn_03',
          projectId: 'proj_03',
          dateKey: '2026-12-08',
          recipientPhone: '+919876522222',
          issuedByUid: 'uid_contractor_3',
          nowMs: t0 + 100_000,
          deliveryAdapter: inbox.adapter,
        });
        assert.equal(g3.ok, true);
        const c3 = inbox.sent[2].code;
        allIssuedCodes.push(c3);
        const bad = c3 === '123456' ? '654321' : '123456';

        for (let i = 1; i <= 5; i++) {
          const fail = verifyWorkConfirmationOtp({
            otpId: g3.otpId,
            code: bad,
            workEventId: 'att_shift_B',
            assignmentId: 'asgn_03',
            projectId: 'proj_03',
            verifierUid: 'uid_worker_3',
            nowMs: t0 + 100_000 + i * 1000,
          });
          assert.equal(fail.verified, false);
          assert.equal(fail.statusCode, i === 5 ? 429 : 400);
          assert.equal('attestationHash' in fail, false);
        }

        const lockedTry = verifyWorkConfirmationOtp({
          otpId: g3.otpId,
          code: c3,
          workEventId: 'att_shift_B',
          assignmentId: 'asgn_03',
          projectId: 'proj_03',
          verifierUid: 'uid_worker_3',
          nowMs: t0 + 110_000,
        });
        assert.equal(lockedTry.verified, false);
        assert.equal(lockedTry.statusCode, 429);
        assert.equal(lockedTry.codeError, 'MAX_ATTEMPTS_EXCEEDED');
      },
    );

    await runCase(
      'Attendance OTP',
      'HTTP attendance OTP routes reject unauthenticated requests (401) and config-status hides secrets',
      async () => {
        const endpoints = [
          { path: '/api/otp/pending', method: 'GET' },
          { path: '/api/otp/generate', method: 'POST' },
          { path: '/api/otp/verify', method: 'POST' },
        ];
        for (const ep of endpoints) {
          const r = await fetch(`${server.baseUrl}${ep.path}`, {
            method: ep.method,
            headers: { 'Content-Type': 'application/json' },
            body: ep.method === 'POST' ? JSON.stringify({}) : undefined,
          });
          assert.equal(r.status, 401, `${ep.method} ${ep.path} must require Firebase auth`);
        }

        const cfgRes = await fetch(`${server.baseUrl}/api/system/config-status`);
        assert.equal(cfgRes.status, 200);
        const cfgText = await cfgRes.text();
        assert.equal(cfgText.includes('TWILIO_AUTH_TOKEN'), false);
        assert.equal(cfgText.includes('RAZORPAY_KEY_SECRET'), false);
        const cfgJson = JSON.parse(cfgText) as Record<string, unknown>;
        assert.equal(typeof cfgJson.smsProviderConfigured, 'boolean');
      },
    );

    await runCase('Attendance OTP', 'Zero OTP codes leaked into captured server logs', () => {
      assert.ok(allIssuedCodes.length >= 6, 'Expected multiple OTPs generated across suites');
      const joinedLogs = capturedLogs.join('\n');
      for (const code of allIssuedCodes) {
        assert.equal(
          joinedLogs.includes(code),
          false,
          `OTP code leaked into server logs!`,
        );
      }
    });
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
    _resetLoginOtpServiceForTests();
    _resetOtpServiceForTests();
    await server.close();
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${passed}/${results.length} tests passed (${failed} failed).`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
