import test from 'node:test';
import assert from 'node:assert/strict';
import {
  _resetLoginOtpServiceForTests,
  issueServerLoginOtp,
  verifyPhoneSessionToken,
  verifyServerLoginOtp,
} from '../src/services/loginOtpService.ts';
import {
  buildCashConfirmationSmsText,
  buildLoginOtpSmsText,
  type CashConfirmationSmsPayload,
  type OtpDeliveryPayload,
} from '../src/services/smsService.ts';
import {
  _resetCashPaymentServiceForTests,
  adminUpdateCashDisputeStatus,
  generateWorkerCashOtp,
  getCashPaymentByIdAuthorized,
  initiateCashPaymentStage1,
  listAllCashPaymentsForAdmin,
  listCashAuditLogsForAdmin,
  listCashPaymentsForWorker,
  processDueCashPaymentJobs,
  WORKER_CASH_OTP_TTL_MS,
  workerConfirmCashPayment,
  workerDisputeCashPayment,
} from '../src/services/cashPaymentService.ts';

// ---------------------------------------------------------------------------
// PART 1: Twilio Fixed-OTP Demo Phone Login + Production Guard Tests
// ---------------------------------------------------------------------------

test('1. Configured demo phone (+917563965747) sends exact Twilio SMS with fixed OTP 789456 and authenticates', async () => {
  _resetLoginOtpServiceForTests();
  const dispatched: { payload: OtpDeliveryPayload; body: string }[] = [];

  const sendRes = await issueServerLoginOtp({
    phoneRaw: '+91 75639 65747',
    clientIp: '10.0.0.1',
    demoPolicyOverride: {
      nodeEnv: 'development',
      enabled: true,
      demoPhoneNumber: '+917563965747',
      demoPhoneOtp: '789456',
    },
    deliveryAdapter: async (payload) => {
      dispatched.push({ payload, body: buildLoginOtpSmsText(payload.code) });
      return {
        delivered: true,
        channel: 'twilio_sms',
        providerMessageId: 'SM_TEST_DEMO_001',
      };
    },
  });

  assert.equal(sendRes.ok, true);
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].payload.toPhoneE164, '+917563965747');
  assert.equal(dispatched[0].payload.code, '789456');
  assert.equal(
    dispatched[0].body,
    'Your Brithak Bandhu verification code is 789456. Do not share this code with anyone.',
  );
  // API response must never leak the OTP code
  assert.equal(JSON.stringify(sendRes).includes('789456'), false);

  const verifyRes = verifyServerLoginOtp({
    sessionId: sendRes.sessionId,
    phoneRaw: '+917563965747',
    code: '789456',
    clientIp: '10.0.0.1',
  });

  assert.equal(verifyRes.verified, true);
  if (verifyRes.verified) {
    assert.equal(verifyRes.authMode, 'twilio_demo_fixed_otp');
    assert.ok(verifyRes.sessionToken.startsWith('bbphone.'));

    const claims = verifyPhoneSessionToken(verifyRes.sessionToken);
    assert.ok(claims);
    assert.equal(claims?.phone, '+917563965747');
    assert.equal(claims?.authMode, 'twilio_demo_fixed_otp');
  }
});

test('2. Incorrect demo OTP is rejected', async () => {
  _resetLoginOtpServiceForTests();
  const sendRes = await issueServerLoginOtp({
    phoneRaw: '+917563965747',
    clientIp: '10.0.0.2',
    demoPolicyOverride: {
      nodeEnv: 'development',
      enabled: true,
      demoPhoneNumber: '+917563965747',
      demoPhoneOtp: '789456',
    },
    deliveryAdapter: async () => ({
      delivered: true,
      channel: 'twilio_sms',
      providerMessageId: 'SM_TEST_DEMO_002',
    }),
  });
  assert.equal(sendRes.ok, true);
  if (!sendRes.ok) return;

  const badRes = verifyServerLoginOtp({
    sessionId: sendRes.sessionId,
    phoneRaw: '+917563965747',
    code: '000000',
    clientIp: '10.0.0.2',
  });
  assert.equal(badRes.verified, false);
  if (!badRes.verified) {
    assert.equal(badRes.codeError, 'INVALID_OTP');
  }
});

test('3. Non-demo phone number receives a random OTP and rejects fixed demo OTP', async () => {
  _resetLoginOtpServiceForTests();
  let deliveredCode = '';
  const sendRes = await issueServerLoginOtp({
    phoneRaw: '+919876543210',
    clientIp: '10.0.0.3',
    demoPolicyOverride: {
      nodeEnv: 'development',
      enabled: true,
      demoPhoneNumber: '+917563965747',
      demoPhoneOtp: '789456',
    },
    deliveryAdapter: async (payload) => {
      deliveredCode = payload.code;
      return {
        delivered: true,
        channel: 'twilio_sms',
        providerMessageId: 'SM_TEST_NON_DEMO_003',
      };
    },
  });
  assert.equal(sendRes.ok, true);
  if (!sendRes.ok) return;
  assert.match(deliveredCode, /^\d{6}$/);
  assert.notEqual(deliveredCode, '789456');

  const wrongRes = verifyServerLoginOtp({
    sessionId: sendRes.sessionId,
    phoneRaw: '+919876543210',
    code: '789456',
    clientIp: '10.0.0.3',
  });
  assert.equal(wrongRes.verified, false);

  const rightRes = verifyServerLoginOtp({
    sessionId: sendRes.sessionId,
    phoneRaw: '+919876543210',
    code: deliveredCode,
    clientIp: '10.0.0.3',
  });
  assert.equal(rightRes.verified, true);
  if (rightRes.verified) {
    assert.equal(rightRes.authMode, 'twilio_sms_otp');
  }
});

test('4. Demo fixed OTP is strictly disabled when NODE_ENV === production', async () => {
  _resetLoginOtpServiceForTests();
  let deliveredCode = '';
  const sendRes = await issueServerLoginOtp({
    phoneRaw: '+917563965747',
    clientIp: '10.0.0.4',
    demoPolicyOverride: {
      nodeEnv: 'production',
      enabled: true,
      demoPhoneNumber: '+917563965747',
      demoPhoneOtp: '789456',
    },
    deliveryAdapter: async (payload) => {
      deliveredCode = payload.code;
      return {
        delivered: true,
        channel: 'twilio_sms',
        providerMessageId: 'SM_TEST_PROD_004',
      };
    },
  });
  assert.equal(sendRes.ok, true);
  assert.match(deliveredCode, /^\d{6}$/);
  assert.notEqual(deliveredCode, '789456');
});

// ---------------------------------------------------------------------------
// PARTS 2–6: Two-Stage Cash Payment Verification, Delayed SMS, Disputes & Audit
// ---------------------------------------------------------------------------

test('5. Stage 1: Correct worker OTP initiates cash payment as AWAITING_WORKER_CONFIRMATION & schedules delayed Twilio SMS', () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');

  const otp = generateWorkerCashOtp({
    workerId: 'worker_ramesh',
    workerName: 'Ramesh Kumar',
    actorUid: 'worker_ramesh',
    nowMs: t0,
  });
  assert.match(otp.code, /^\d{6}$/);

  const res = initiateCashPaymentStage1({
    builderId: 'builder_apex',
    builderName: 'Rajeshwar Singhania',
    workerId: 'worker_ramesh',
    workerName: 'Ramesh Kumar',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_horizon',
    siteName: 'Horizon Heights Tower B',
    amountInr: 950,
    otpCode: otp.code,
    idempotencyKey: 'idem_cash_001',
    nowMs: t0 + 30_000,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.idempotentReplay, false);
    assert.equal(
      res.message,
      'Cash payment initiated successfully. Final confirmation will be requested from the worker shortly.',
    );
    assert.equal(res.transaction.paymentMethod, 'CASH');
    assert.equal(res.transaction.status, 'AWAITING_WORKER_CONFIRMATION');
    assert.equal(res.transaction.amountInr, 950);
    assert.ok(res.transaction.transactionReference.startsWith('BB-CASH-'));
    assert.ok(res.transaction.notification);
    assert.equal(res.transaction.notification?.deliveryStatus, 'SCHEDULED');

    // Default delay is 150 minutes (2h 30m), clamped within 120–180 min
    const delayMin = Math.round(
      (Date.parse(res.transaction.notification!.scheduledAt) - (t0 + 30_000)) / 60_000,
    );
    assert.ok(delayMin >= 120 && delayMin <= 180, `Expected 120-180m delay, got ${delayMin}m`);
  }
});

test('6 & 7. Incorrect worker OTP and cross-worker OTP are rejected and logged', () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');

  const otpWorkerA = generateWorkerCashOtp({
    workerId: 'worker_A',
    workerName: 'Worker A',
    actorUid: 'worker_A',
    nowMs: t0,
  });

  const wrongCode = otpWorkerA.code === '123456' ? '654321' : '123456';
  const wrongRes = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Builder One',
    workerId: 'worker_A',
    workerName: 'Worker A',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site Alpha',
    amountInr: 800,
    otpCode: wrongCode,
    nowMs: t0 + 1000,
  });
  assert.equal(wrongRes.ok, false);
  if (!wrongRes.ok) {
    assert.equal(wrongRes.codeError, 'INVALID_OTP');
  }

  const crossWorkerRes = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Builder One',
    workerId: 'worker_B',
    workerName: 'Worker B',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site Alpha',
    amountInr: 800,
    otpCode: otpWorkerA.code,
    nowMs: t0 + 2000,
  });
  assert.equal(crossWorkerRes.ok, false);

  const logs = listCashAuditLogsForAdmin();
  assert.ok(logs.some((l) => l.eventType === 'OTP_VERIFICATION_FAILED'));
});

test('8 & 9. Expired OTP and already-consumed OTP are strictly rejected', () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');

  const expiredOtp = generateWorkerCashOtp({
    workerId: 'worker_exp',
    workerName: 'Expired Worker',
    actorUid: 'worker_exp',
    nowMs: t0,
  });
  const expRes = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Builder One',
    workerId: 'worker_exp',
    workerName: 'Expired Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site Alpha',
    amountInr: 700,
    otpCode: expiredOtp.code,
    nowMs: t0 + WORKER_CASH_OTP_TTL_MS + 1000,
  });
  assert.equal(expRes.ok, false);
  if (!expRes.ok) {
    assert.equal(expRes.statusCode, 410);
    assert.equal(expRes.codeError, 'OTP_EXPIRED');
  }

  const freshOtp = generateWorkerCashOtp({
    workerId: 'worker_single',
    workerName: 'Single Use Worker',
    actorUid: 'worker_single',
    nowMs: t0,
  });
  const first = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Builder One',
    workerId: 'worker_single',
    workerName: 'Single Use Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site Alpha',
    amountInr: 750,
    otpCode: freshOtp.code,
    idempotencyKey: 'idem_first',
    nowMs: t0 + 5000,
  });
  assert.equal(first.ok, true);

  const reuse = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Builder One',
    workerId: 'worker_single',
    workerName: 'Single Use Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site Alpha',
    amountInr: 750,
    otpCode: freshOtp.code,
    idempotencyKey: 'idem_second_attempt',
    nowMs: t0 + 6000,
  });
  assert.equal(reuse.ok, false);
  if (!reuse.ok) {
    assert.equal(reuse.statusCode, 409);
    assert.equal(reuse.codeError, 'OTP_ALREADY_USED');
  }
});

test('10. Duplicate payment submission with same idempotencyKey returns original transaction without duplicates', () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');
  const otp = generateWorkerCashOtp({
    workerId: 'worker_idem',
    workerName: 'Idem Worker',
    actorUid: 'worker_idem',
    nowMs: t0,
  });

  const first = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Builder One',
    workerId: 'worker_idem',
    workerName: 'Idem Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site Alpha',
    amountInr: 900,
    otpCode: otp.code,
    idempotencyKey: 'idem_repeat_key',
    nowMs: t0 + 1000,
  });
  assert.equal(first.ok, true);

  const second = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Builder One',
    workerId: 'worker_idem',
    workerName: 'Idem Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site Alpha',
    amountInr: 900,
    otpCode: otp.code,
    idempotencyKey: 'idem_repeat_key',
    nowMs: t0 + 2000,
  });
  assert.equal(second.ok, true);
  if (first.ok && second.ok) {
    assert.equal(second.idempotentReplay, true);
    assert.equal(second.transaction.id, first.transaction.id);
    assert.equal(listCashPaymentsForWorker('worker_idem').length, 1);
  }
});

test('11. Scheduled Twilio SMS dispatches exact fraud-prevention wording once without duplicates', async () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');
  const otp = generateWorkerCashOtp({
    workerId: 'worker_sms',
    workerName: 'SMS Worker',
    actorUid: 'worker_sms',
    nowMs: t0,
  });
  const initiated = initiateCashPaymentStage1({
    builderId: 'builder_1',
    builderName: 'Apex Builders',
    workerId: 'worker_sms',
    workerName: 'SMS Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Skyline Metro Yard',
    amountInr: 1200,
    otpCode: otp.code,
    delayMinutesOverride: 150,
    nowMs: t0,
  });
  assert.equal(initiated.ok, true);

  const sentPayloads: { payload: CashConfirmationSmsPayload; body: string }[] = [];
  const mockAdapter = async (payload: CashConfirmationSmsPayload) => {
    sentPayloads.push({ payload, body: buildCashConfirmationSmsText(payload) });
    return {
      delivered: true,
      channel: 'twilio_sms' as const,
      providerMessageId: 'SM_CASH_CONFIRM_001',
    };
  };

  // Before delay elapses (60 min): should NOT dispatch
  const earlyTick = await processDueCashPaymentJobs({
    nowMs: t0 + 60 * 60_000,
    smsAdapter: mockAdapter,
  });
  assert.equal(earlyTick.smsAttempted, 0);
  assert.equal(sentPayloads.length, 0);

  // At 150 min: MUST dispatch exactly once
  const dueTick = await processDueCashPaymentJobs({
    nowMs: t0 + 150 * 60_000,
    smsAdapter: mockAdapter,
  });
  assert.equal(dueTick.smsSent, 1);
  assert.equal(sentPayloads.length, 1);
  assert.ok(
    sentPayloads[0].body.startsWith(
      'Brithak Bandhu: A cash payment of ₹1,200 was recorded by Apex Builders for your work at Skyline Metro Yard. Please log in to your worker portal to confirm whether you received this payment. If you did not receive it, report a dispute.',
    ),
  );
  // Must never include OTPs or credentials
  assert.equal(sentPayloads[0].body.includes(otp.code), false);

  // Second tick at 151 min: MUST NOT re-send
  const secondTick = await processDueCashPaymentJobs({
    nowMs: t0 + 151 * 60_000,
    smsAdapter: mockAdapter,
  });
  assert.equal(secondTick.smsAttempted, 0);
  assert.equal(sentPayloads.length, 1);

  const workerTx = listCashPaymentsForWorker('worker_sms')[0];
  assert.equal(workerTx.notification?.deliveryStatus, 'SENT');
  assert.equal(workerTx.notification?.twilioMessageSid, 'SM_CASH_CONFIRM_001');
});

test('12, 13 & 14. Worker confirms receipt (CONFIRMED), disputes payment (DISPUTED + OPEN dispute), and unanswered expires to NO_RESPONSE', async () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');

  const makeTx = (workerId: string, amountInr: number) => {
    const otp = generateWorkerCashOtp({ workerId, workerName: workerId, actorUid: workerId, nowMs: t0 });
    const res = initiateCashPaymentStage1({
      builderId: 'builder_main',
      builderName: 'Main Builder',
      workerId,
      workerName: workerId,
      workerPhoneRaw: '+917563965747',
      siteId: 'site_main',
      siteName: 'Tower C',
      amountInr,
      otpCode: otp.code,
      deadlineHoursOverride: 24,
      nowMs: t0,
    });
    assert.equal(res.ok, true);
    return res.ok ? res.transaction : null!;
  };

  const txConfirm = makeTx('worker_confirm', 950);
  const txDispute = makeTx('worker_dispute', 850);
  const txNoResp = makeTx('worker_noresp', 650);

  const confirmed = workerConfirmCashPayment({
    transactionId: txConfirm.id,
    workerUid: 'worker_confirm',
    nowMs: t0 + 3 * 3600_000,
  });
  assert.equal(confirmed.ok, true);
  if (confirmed.ok) {
    assert.equal(confirmed.transaction.status, 'CONFIRMED');
    assert.equal(confirmed.transaction.workerResponse, 'RECEIVED');
    assert.ok(confirmed.transaction.workerConfirmedAt);
  }

  const disputed = workerDisputeCashPayment({
    transactionId: txDispute.id,
    workerUid: 'worker_dispute',
    reason: 'Did not receive cash after sharing OTP.',
    nowMs: t0 + 3 * 3600_000,
  });
  assert.equal(disputed.ok, true);
  if (disputed.ok) {
    assert.equal(disputed.transaction.status, 'DISPUTED');
    assert.equal(disputed.transaction.workerResponse, 'NOT_RECEIVED');
    assert.equal(disputed.transaction.disputeStatus, 'OPEN');
    assert.ok(disputed.transaction.disputeId);

    const inv = adminUpdateCashDisputeStatus({
      disputeId: disputed.transaction.disputeId!,
      status: 'UNDER_INVESTIGATION',
      resolutionNote: 'Reviewing site CCTV and wage book.',
      adminUid: 'admin_1',
    });
    assert.equal(inv.ok, true);
  }

  // Deadline is scheduledAt (t0 + 2.5h) + 24h = t0 + 26.5h; tick at t0 + 28h marks NO_RESPONSE
  const expiryTick = await processDueCashPaymentJobs({
    nowMs: t0 + 28 * 3600_000,
    smsAdapter: async () => ({
      delivered: true,
      channel: 'twilio_sms' as const,
      providerMessageId: 'SM_EXP_TICK',
    }),
  });
  assert.equal(expiryTick.noResponseMarked, 1);

  const afterNoResp = listCashPaymentsForWorker('worker_noresp')[0];
  assert.equal(afterNoResp.status, 'NO_RESPONSE');
  assert.notEqual(afterNoResp.status, 'CONFIRMED');

  const adminAll = listAllCashPaymentsForAdmin();
  assert.equal(adminAll.summary.total, 3);
  assert.equal(adminAll.summary.confirmed, 1);
  assert.equal(adminAll.summary.disputed, 1);
  assert.equal(adminAll.summary.noResponse, 1);
  assert.equal(listAllCashPaymentsForAdmin('DISPUTED').transactions.length, 1);
});

test('15. Unauthorized builder or worker cannot access or mutate another user transaction', () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');
  const otp = generateWorkerCashOtp({
    workerId: 'worker_owner',
    workerName: 'Owner Worker',
    actorUid: 'worker_owner',
    nowMs: t0,
  });
  const init = initiateCashPaymentStage1({
    builderId: 'builder_owner',
    builderName: 'Owner Builder',
    workerId: 'worker_owner',
    workerName: 'Owner Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_1',
    siteName: 'Site 1',
    amountInr: 1000,
    otpCode: otp.code,
    nowMs: t0,
  });
  assert.equal(init.ok, true);
  const txId = init.ok ? init.transaction.id : '';

  const unauthRead = getCashPaymentByIdAuthorized({
    transactionId: txId,
    callerUid: 'builder_intruder',
    isAdmin: false,
  });
  assert.equal(unauthRead.ok, false);
  if (!unauthRead.ok) {
    assert.equal(unauthRead.statusCode, 403);
    assert.equal(unauthRead.codeError, 'ACCESS_DENIED');
  }

  const unauthConfirm = workerConfirmCashPayment({
    transactionId: txId,
    workerUid: 'worker_intruder',
    nowMs: t0 + 5000,
  });
  assert.equal(unauthConfirm.ok, false);
  if (!unauthConfirm.ok) {
    assert.equal(unauthConfirm.statusCode, 403);
    assert.equal(unauthConfirm.codeError, 'ACCESS_DENIED');
  }

  const adminRead = getCashPaymentByIdAuthorized({
    transactionId: txId,
    callerUid: 'admin_user',
    isAdmin: true,
  });
  assert.equal(adminRead.ok, true);
});

test('16. SMS delivery failures transition through RETRY_PENDING with backoff and mark FAILED after exhausting retries', async () => {
  _resetCashPaymentServiceForTests(':memory:');
  const t0 = Date.parse('2026-12-10T10:00:00.000Z');
  const otp = generateWorkerCashOtp({
    workerId: 'worker_fail_sms',
    workerName: 'Retry Worker',
    actorUid: 'worker_fail_sms',
    nowMs: t0,
  });
  const init = initiateCashPaymentStage1({
    builderId: 'builder_retry',
    builderName: 'Retry Builder',
    workerId: 'worker_fail_sms',
    workerName: 'Retry Worker',
    workerPhoneRaw: '+917563965747',
    siteId: 'site_retry',
    siteName: 'Retry Site',
    amountInr: 700,
    otpCode: otp.code,
    delayMinutesOverride: 120,
    nowMs: t0,
  });
  assert.equal(init.ok, true);

  const failingAdapter = async () => ({
    delivered: false,
    channel: 'twilio_sms' as const,
    error: 'Twilio rejected unverified trial destination.',
  });

  // Attempt 1 -> RETRY_PENDING
  const r1 = await processDueCashPaymentJobs({
    nowMs: t0 + 120 * 60_000,
    smsAdapter: failingAdapter,
  });
  assert.equal(r1.smsFailed, 1);
  let tx = listCashPaymentsForWorker('worker_fail_sms')[0];
  assert.equal(tx.notification?.deliveryStatus, 'RETRY_PENDING');
  assert.equal(tx.notification?.retryCount, 1);

  // Attempt 2 -> RETRY_PENDING
  const r2 = await processDueCashPaymentJobs({
    nowMs: t0 + 130 * 60_000,
    smsAdapter: failingAdapter,
  });
  assert.equal(r2.smsFailed, 1);
  tx = listCashPaymentsForWorker('worker_fail_sms')[0];
  assert.equal(tx.notification?.deliveryStatus, 'RETRY_PENDING');
  assert.equal(tx.notification?.retryCount, 2);

  // Attempt 3 -> FAILED (maxRetries = 3 reached)
  const r3 = await processDueCashPaymentJobs({
    nowMs: t0 + 160 * 60_000,
    smsAdapter: failingAdapter,
  });
  assert.equal(r3.smsFailed, 1);
  tx = listCashPaymentsForWorker('worker_fail_sms')[0];
  assert.equal(tx.notification?.deliveryStatus, 'FAILED');
  assert.equal(tx.notification?.retryCount, 3);
  assert.ok(tx.notification?.lastError?.includes('Twilio'));
});
