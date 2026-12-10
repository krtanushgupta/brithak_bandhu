import express from 'express';
import { envConfig, getPublicConfigStatus } from '../config/env.ts';
import { requireFirebaseAuth, verifyFirebaseIdToken } from '../middleware/auth.ts';
import {
  createWagePaymentOrder,
  getRecentWebhookAudit,
  getRouteDisbursementArchitecture,
  verifyAndReconcileRazorpayPayment,
  verifyRazorpayWebhook,
} from '../services/razorpayService.ts';
import {
  confirmIdentityVerificationOtp,
  generateWorkConfirmationOtp,
  initiateIdentityVerificationOtp,
  listPendingAttendanceOtpsForUser,
  verifyWorkConfirmationOtp,
} from '../services/otpService.ts';
import {
  evaluateLoginOtpSendThrottle,
  evaluateLoginOtpVerifyGuard,
  issueServerLoginOtp,
  verifyServerLoginOtp,
} from '../services/loginOtpService.ts';
import {
  checkTwilioVerifyOtp,
  consumeRegistrationPhoneProof,
  sendTwilioVerifyOtp,
  type RegistrationRole,
  type VerifyPurpose,
} from '../services/twilioVerifyService.ts';
import {
  fetchAuthoritativeAttendanceDoc,
  fetchCallerPrivateContactPhone,
  fetchAuthenticatedAgnesProfile,
} from '../services/firestoreRest.ts';
import {
  askAgnesAssistant,
  runAgnesMediation,
  runAgnesModeration,
  runAgnesVision,
} from '../services/agnesService.ts';

export const apiRouter = express.Router();

async function resolveAgnesProfile(req: express.Request, res: express.Response) {
  const uid = req.user?.uid;
  const token = req.authToken;
  if (!uid || !token) {
    res.status(401).json({ error: 'Authenticated Firebase identity is required.' });
    return null;
  }
  const result = await fetchAuthenticatedAgnesProfile(uid, token);
  if (!result.ok) {
    res.status(403).json({ error: result.error });
    return null;
  }
  return result.profile;
}


// Safe configuration status (never returns secrets)
apiRouter.get('/system/config-status', (_req, res) => {
  res.json(getPublicConfigStatus());
});

// --- Login OTP Pre-Auth Routes (Strictly Rate-Limited, Never Expose OTPs) ---
apiRouter.post('/auth/login-otp/preflight', (req, res) => {
  const { phone } = req.body as Record<string, unknown>;
  if (typeof phone !== 'string' || !phone.trim()) {
    res.status(400).json({ error: 'Enter a valid mobile number with country code.' });
    return;
  }

  const result = evaluateLoginOtpSendThrottle({
    phoneRaw: phone,
    clientIp: req.ip || 'unknown',
  });
  if (!result.ok) {
    res.status(result.statusCode).json({
      ok: false,
      code: result.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      error: result.error,
    });
    return;
  }

  res.json({
    ok: true,
    phoneE164: result.phoneE164,
    maskedPhone: result.maskedPhone,
    resendAfterSeconds: 0,
    remainingRequests: result.remainingRequests,
  });
});

apiRouter.post('/auth/login-otp/verify-guard', (req, res) => {
  const { phone } = req.body as Record<string, unknown>;
  if (typeof phone !== 'string' || !phone.trim()) {
    res.status(400).json({ error: 'Invalid verification request.' });
    return;
  }

  const result = evaluateLoginOtpVerifyGuard({
    phoneRaw: phone,
    clientIp: req.ip || 'unknown',
  });
  if (!result.ok) {
    res.status(result.statusCode).json({
      ok: false,
      code: result.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      error: result.error,
    });
    return;
  }

  res.json({
    ok: true,
    remainingAttemptsInWindow: result.remainingAttemptsInWindow,
  });
});

apiRouter.post('/auth/login-otp/send', async (req, res) => {
  const { phone } = req.body as Record<string, unknown>;
  if (typeof phone !== 'string' || !phone.trim()) {
    res.status(400).json({ error: 'Enter a valid mobile number with country code.' });
    return;
  }

  const result = await issueServerLoginOtp({
    phoneRaw: phone,
    clientIp: req.ip || 'unknown',
  });
  if (!result.ok) {
    res.status(result.statusCode).json({
      ok: false,
      code: result.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      error: result.error,
    });
    return;
  }

  res.status(201).json(result);
});

apiRouter.post('/auth/login-otp/verify', (req, res) => {
  const { sessionId, phone, code } = req.body as Record<string, unknown>;
  if (
    typeof sessionId !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,128}$/.test(sessionId.trim()) ||
    typeof phone !== 'string' ||
    !phone.trim() ||
    typeof code !== 'string' ||
    !/^\d{6}$/.test(code.trim())
  ) {
    res.status(400).json({ error: 'Provide a valid session reference, phone number, and 6-digit code.' });
    return;
  }

  const result = verifyServerLoginOtp({
    sessionId,
    phoneRaw: phone,
    code,
    clientIp: req.ip || 'unknown',
  });
  if (!result.verified) {
    res.status(result.statusCode).json({
      verified: false,
      code: result.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      remainingAttempts: 'remainingAttempts' in result ? result.remainingAttempts : undefined,
      error: result.error,
    });
    return;
  }

  res.json(result);
});

// Razorpay Webhook (unauthenticated external callback secured strictly by HMAC-SHA256 webhook signature)
apiRouter.post('/payments/webhook', (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  if (typeof signature !== 'string' || !signature) {
    res.status(400).json({ error: 'Missing x-razorpay-signature header.' });
    return;
  }
  if (!req.rawBody || req.rawBody.length === 0) {
    res.status(400).json({ error: 'Empty webhook payload.' });
    return;
  }

  const result = verifyRazorpayWebhook(req.rawBody, signature);
  if (!result.configured) {
    res.status(503).json({ error: result.error });
    return;
  }
  if (!result.valid) {
    res.status(401).json({ error: result.error });
    return;
  }

  res.status(200).json({ received: true, auditEntry: result.auditEntry });
});

// --- Twilio Verify API v2 OTP Generation & Verification Routes ---
async function resolveOptionalAuthenticatedUid(
  req: express.Request,
): Promise<{ ok: true; uid?: string } | { ok: false; error: string }> {
  const authHeader = req.headers.authorization;
  if (!authHeader) return { ok: true };
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, error: 'Malformed Authorization header.' };
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return { ok: false, error: 'Empty authentication token.' };
  }
  try {
    const user = await verifyFirebaseIdToken(token);
    return { ok: true, uid: user.uid };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid authentication token.',
    };
  }
}

apiRouter.post('/verify-otp/send', async (req, res) => {
  const authCheck = await resolveOptionalAuthenticatedUid(req);
  if (!authCheck.ok) {
    res.status(401).json({ ok: false, error: authCheck.error });
    return;
  }

  const { phone, purpose, role } = req.body as Record<string, unknown>;
  if (typeof phone !== 'string' || !phone.trim()) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_PHONE',
      error: 'Enter a valid mobile number with country code (e.g. +919876543210).',
    });
    return;
  }

  const validPurpose: VerifyPurpose = purpose === 'login' ? 'login' : 'registration';
  const validRole: RegistrationRole | undefined =
    role === 'worker' || role === 'contractor' || role === 'builder' ? role : undefined;

  const result = await sendTwilioVerifyOtp({
    phoneRaw: phone,
    clientIp: req.ip || 'unknown',
    purpose: validPurpose,
    role: validRole,
    boundUid: authCheck.uid,
  });

  if (!result.ok) {
    res.status(result.statusCode).json({
      ok: false,
      code: result.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      error: result.error,
    });
    return;
  }

  res.status(201).json(result);
});

apiRouter.post('/verify-otp/check', async (req, res) => {
  const authCheck = await resolveOptionalAuthenticatedUid(req);
  if (!authCheck.ok) {
    res.status(401).json({ verified: false, error: authCheck.error });
    return;
  }

  const { phone, code, challengeId, purpose, role } = req.body as Record<string, unknown>;
  if (
    typeof phone !== 'string' ||
    !phone.trim() ||
    typeof code !== 'string' ||
    !/^\d{6}$/.test(code.trim())
  ) {
    res.status(400).json({
      verified: false,
      code: 'INVALID_OTP_FORMAT',
      error: 'Provide your phone number and the complete 6-digit SMS verification code.',
    });
    return;
  }

  const validPurpose: VerifyPurpose = purpose === 'login' ? 'login' : 'registration';
  const validRole: RegistrationRole | undefined =
    role === 'worker' || role === 'contractor' || role === 'builder' ? role : undefined;

  const result = await checkTwilioVerifyOtp({
    phoneRaw: phone,
    code,
    clientIp: req.ip || 'unknown',
    challengeId: typeof challengeId === 'string' ? challengeId.slice(0, 128) : undefined,
    purpose: validPurpose,
    role: validRole,
    boundUid: authCheck.uid,
  });

  if (!result.verified) {
    res.status(result.statusCode).json({
      verified: false,
      code: result.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      remainingAttempts: 'remainingAttempts' in result ? result.remainingAttempts : undefined,
      error: result.error,
    });
    return;
  }

  res.json(result);
});

// All routes below require cryptographically verified Firebase ID token
apiRouter.use(requireFirebaseAuth);

// --- Authoritative Server-Side Registration Phone Proof Verification Gate ---
apiRouter.post('/auth/registration/complete-phone-verification', (req, res) => {
  const { phone, role, verificationToken } = req.body as Record<string, unknown>;
  if (
    typeof phone !== 'string' ||
    !phone.trim() ||
    (role !== 'worker' && role !== 'contractor' && role !== 'builder')
  ) {
    res.status(400).json({
      trusted: false,
      code: 'INVALID_REQUEST',
      error: 'A valid phone number and registration role are required.',
    });
    return;
  }

  const result = consumeRegistrationPhoneProof({
    uid: req.user!.uid,
    phoneRaw: phone,
    role,
    verificationToken: typeof verificationToken === 'string' ? verificationToken : undefined,
    firebaseAuthPhoneNumber: req.user!.phoneNumber || undefined,
  });

  if (!result.trusted) {
    res.status(result.statusCode).json({
      trusted: false,
      code: result.codeError,
      error: result.error,
    });
    return;
  }

  res.json(result);
});

// --- Razorpay Payments API ---
apiRouter.get('/payments/route-architecture', (_req, res) => {
  res.json({
    architecture: getRouteDisbursementArchitecture(),
    recentWebhooks: getRecentWebhookAudit(),
  });
});

apiRouter.post('/payments/create-order', async (req, res) => {
  try {
    const {
      internalPaymentId,
      amountInr,
      workerId,
      projectId,
      workRecordId,
    } = req.body as Record<string, unknown>;

    if (
      typeof internalPaymentId !== 'string' ||
      !/^[a-zA-Z0-9_-]{4,64}$/.test(internalPaymentId) ||
      typeof workerId !== 'string' ||
      !/^[a-zA-Z0-9_-]{4,128}$/.test(workerId) ||
      typeof projectId !== 'string' ||
      !/^[a-zA-Z0-9_-]{4,128}$/.test(projectId) ||
      typeof workRecordId !== 'string' ||
      !/^[a-zA-Z0-9_-]{4,128}$/.test(workRecordId) ||
      typeof amountInr !== 'number' ||
      !Number.isFinite(amountInr) ||
      amountInr < 1
    ) {
      res.status(400).json({ error: 'Valid payment, attendance, worker, project, and amount details are required.' });
      return;
    }

    // Never trust client-submitted wage, worker, project, or attendance ownership.
    // Re-read the attendance record under the caller's Firebase identity and Firestore rules.
    const attendanceResult = await fetchAuthoritativeAttendanceDoc(workRecordId, req.authToken!);
    if (!attendanceResult.ok || !attendanceResult.doc) {
      res.status(attendanceResult.forbidden ? 403 : attendanceResult.notFound ? 404 : 503).json({
        error: attendanceResult.error || 'Unable to verify the authoritative attendance record.',
      });
      return;
    }

    const attendance = attendanceResult.doc;
    const authoritativeAmount = attendance.wageEarnedInr;
    const amountMatches =
      Number.isFinite(authoritativeAmount) &&
      Math.round(authoritativeAmount * 100) === Math.round(amountInr * 100);
    const recordMatches =
      attendance.workerId === workerId &&
      attendance.projectId === projectId &&
      attendance.contractorId === req.user!.uid &&
      attendance.otpVerified === true &&
      (attendance.locked === true || attendance.status === 'Verified');

    if (!recordMatches || !amountMatches) {
      res.status(403).json({
        error: 'Payment rejected: the authenticated contractor, worker, project, verified attendance, or wage amount does not match the authoritative record.',
      });
      return;
    }

    // A worker linked-account ID is a privileged payout destination and must never
    // be accepted from the browser. Direct Route transfers remain disabled until
    // the destination is resolved from a server-controlled, verified mapping.
    if (envConfig.razorpayRouteEnabled) {
      res.status(409).json({
        error: 'Direct worker transfers are not enabled for this request. A server-verified linked-account mapping is required.',
      });
      return;
    }

    const orderResult = await createWagePaymentOrder({
      internalPaymentId,
      amountInr: authoritativeAmount,
      workerId: attendance.workerId,
      contractorId: req.user!.uid,
      projectId: attendance.projectId,
      workRecordId,
    });

    if (!orderResult.configured) {
      res.status(503).json({
        configured: false,
        code: 'RAZORPAY_NOT_CONFIGURED',
        error: orderResult.error,
      });
      return;
    }

    res.status(201).json(orderResult);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to create Razorpay order';
    res.status(400).json({ error: message });
  }
});

apiRouter.post('/payments/verify-signature', async (req, res) => {
  try {
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature, expectedAmountInr } =
      req.body as Record<string, unknown>;

    if (
      typeof razorpayOrderId !== 'string' ||
      typeof razorpayPaymentId !== 'string' ||
      typeof razorpaySignature !== 'string' ||
      typeof expectedAmountInr !== 'number'
    ) {
      res.status(400).json({ error: 'Missing required Razorpay verification fields.' });
      return;
    }

    const result = await verifyAndReconcileRazorpayPayment({
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      expectedAmountInr,
    });

    if (!result.configured) {
      res.status(503).json(result);
      return;
    }
    if (!result.verified) {
      res.status(400).json(result);
      return;
    }

    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to verify Razorpay payment';
    res.status(500).json({ error: message });
  }
});

// --- Six-Digit OTP Attendance Confirmation (Bound to Worker, Assignment, Site & Attendance Event) ---
apiRouter.get('/otp/pending', (req, res) => {
  const pending = listPendingAttendanceOtpsForUser(req.user!.uid);
  res.json({ pending });
});

apiRouter.post('/otp/generate', async (req, res) => {
  const {
    workEventId,
    workerId,
    workerName,
    assignmentId,
    projectId,
    projectName,
    builderId,
    dateKey,
    shiftType,
    dailyWageInr,
    workerPhone,
  } = req.body as Record<string, unknown>;

  if (
    typeof workEventId !== 'string' ||
    !/^[a-zA-Z0-9_-]{4,128}$/.test(workEventId) ||
    typeof workerId !== 'string' ||
    !/^[a-zA-Z0-9_-]{4,128}$/.test(workerId) ||
    typeof assignmentId !== 'string' ||
    !/^[a-zA-Z0-9_-]{4,128}$/.test(assignmentId) ||
    typeof projectId !== 'string' ||
    !/^[a-zA-Z0-9_-]{4,128}$/.test(projectId) ||
    typeof dateKey !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)
  ) {
    res.status(400).json({
      error:
        'Valid workEventId, workerId, assignmentId, projectId, and dateKey (YYYY-MM-DD) are required.',
    });
    return;
  }

  // Server-side authoritative verification against Firestore using caller's verified Firebase ID token
  const authDocResult = await fetchAuthoritativeAttendanceDoc(workEventId, req.authToken || '');
  if (!authDocResult.ok || !authDocResult.doc) {
    const status = authDocResult.notFound ? 404 : authDocResult.forbidden ? 403 : 502;
    res.status(status).json({ error: authDocResult.error || 'Unable to verify attendance record.' });
    return;
  }

  // Resolve worker's destination phone: caller's verified Firebase phone (if worker self-requests),
  // worker's private contact vault (if worker self-requests), or explicitly supplied workerPhone.
  let recipientPhone = typeof workerPhone === 'string' ? workerPhone.trim() : '';
  if (!recipientPhone && req.user!.uid === authDocResult.doc.workerId) {
    recipientPhone =
      req.user!.phoneNumber ||
      (await fetchCallerPrivateContactPhone(req.user!.uid, req.authToken || '')) ||
      '';
  }

  const generated = await generateWorkConfirmationOtp({
    workEventId,
    workerId,
    workerName:
      authDocResult.doc.workerName || (typeof workerName === 'string' ? workerName : undefined),
    assignmentId,
    projectId,
    projectName:
      authDocResult.doc.projectName || (typeof projectName === 'string' ? projectName : undefined),
    builderId: authDocResult.doc.builderId || (typeof builderId === 'string' ? builderId : undefined),
    contractorId: authDocResult.doc.contractorId,
    dateKey,
    shiftType:
      authDocResult.doc.shiftType ||
      (shiftType === 'Half Day' || shiftType === 'Overtime' || shiftType === 'Full Day'
        ? shiftType
        : undefined),
    dailyWageInr:
      authDocResult.doc.wageEarnedInr || (typeof dailyWageInr === 'number' ? dailyWageInr : undefined),
    recipientPhone,
    issuedByUid: req.user!.uid,
    authoritativeAttendance: authDocResult.doc,
  });

  if (!generated.ok) {
    res.status(generated.statusCode).json({
      ok: false,
      code: generated.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in generated ? generated.retryAfterSeconds : undefined,
      error: generated.error,
    });
    return;
  }

  res.status(201).json(generated);
});

apiRouter.post('/otp/verify', async (req, res) => {
  const { otpId, code, workEventId, assignmentId, projectId } = req.body as Record<string, unknown>;
  if (
    typeof code !== 'string' ||
    !/^\d{6}$/.test(code.trim()) ||
    typeof workEventId !== 'string' ||
    !/^[a-zA-Z0-9_-]{4,128}$/.test(workEventId) ||
    typeof assignmentId !== 'string' ||
    !/^[a-zA-Z0-9_-]{4,128}$/.test(assignmentId) ||
    typeof projectId !== 'string' ||
    !/^[a-zA-Z0-9_-]{4,128}$/.test(projectId)
  ) {
    res.status(400).json({
      error:
        'Provide a valid 6-digit OTP along with workEventId, assignmentId, and projectId.',
    });
    return;
  }

  // Server-side authoritative verification against Firestore using the worker's Firebase ID token
  const authDocResult = await fetchAuthoritativeAttendanceDoc(workEventId, req.authToken || '');
  if (!authDocResult.ok || !authDocResult.doc) {
    const status = authDocResult.notFound ? 404 : authDocResult.forbidden ? 403 : 502;
    res.status(status).json({ error: authDocResult.error || 'Unable to verify attendance record.' });
    return;
  }

  const result = verifyWorkConfirmationOtp({
    otpId: typeof otpId === 'string' ? otpId : undefined,
    code,
    workEventId,
    assignmentId,
    projectId,
    verifierUid: req.user!.uid,
    authoritativeAttendance: authDocResult.doc,
  });

  if (!result.verified) {
    res.status(result.statusCode).json({
      verified: false,
      code: result.codeError,
      retryAfterSeconds: 'retryAfterSeconds' in result ? result.retryAfterSeconds : undefined,
      remainingAttempts: 'remainingAttempts' in result ? result.remainingAttempts : undefined,
      error: result.error,
    });
    return;
  }

  res.json(result);
});

// --- Identity Verification Workflow (Never stores Aadhaar/raw IDs or exposes OTPs) ---
apiRouter.post('/verification/initiate', async (req, res) => {
  const { documentType, maskedLast4 } = req.body as Record<string, unknown>;
  const allowedDocs = ['Aadhaar (eKYC Ref)', 'Voter ID', 'e-Shram Card', 'PAN'];
  if (
    typeof documentType !== 'string' ||
    !allowedDocs.includes(documentType) ||
    typeof maskedLast4 !== 'string' ||
    !/^\d{4}$/.test(maskedLast4)
  ) {
    res.status(400).json({
      error:
        'Provide an allowed document type and only the last 4 digits. Never submit raw identity numbers.',
    });
    return;
  }

  const recipientPhone =
    req.user!.phoneNumber ||
    (await fetchCallerPrivateContactPhone(req.user!.uid, req.authToken || '')) ||
    undefined;

  const result = await initiateIdentityVerificationOtp({
    workerId: req.user!.uid,
    documentType,
    maskedLast4,
    recipientPhone,
  });

  if (!result.ok) {
    res.status(result.statusCode).json(result);
    return;
  }

  res.status(201).json(result);
});

apiRouter.post('/verification/confirm-otp', (req, res) => {
  const { sessionId, code } = req.body as Record<string, unknown>;
  if (typeof sessionId !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
    res.status(400).json({ error: 'Provide a valid verification session ID and 6-digit OTP.' });
    return;
  }

  const result = confirmIdentityVerificationOtp({
    sessionId,
    code,
    workerId: req.user!.uid,
  });

  if (!result.verified) {
    res.status(result.statusCode).json(result);
    return;
  }

  res.json(result);
});

// --- Agnes AI Hybrid Moderator, Mediator & Vision ---
apiRouter.post('/agnes/assist', async (req, res) => {
  try {
    const profile = await resolveAgnesProfile(req, res);
    if (!profile) return;
    const { message, history, contextSummary } = req.body as Record<string, unknown>;
    if (typeof message !== 'string' || message.trim().length === 0 || message.length > 2000) {
      res.status(400).json({ error: 'A message (max 2000 chars) is required.' });
      return;
    }
    const safeHistory = Array.isArray(history)
      ? history.filter((h): h is { sender: 'user' | 'agnes'; text: string } =>
          Boolean(h) && typeof h === 'object' &&
          ((h as { sender?: string }).sender === 'user' || (h as { sender?: string }).sender === 'agnes') &&
          typeof (h as { text?: string }).text === 'string').slice(-8)
      : [];
    const result = await askAgnesAssistant({
      role: profile.role,
      userName: profile.displayName,
      message: message.trim(),
      history: safeHistory,
      contextSummary: contextSummary && typeof contextSummary === 'object' && !Array.isArray(contextSummary)
        ? contextSummary as Record<string, unknown>
        : {},
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agnes assistant unavailable';
    res.status(502).json({ error: message });
  }
});

apiRouter.post('/agnes/moderate', async (req, res) => {
  try {
    const profile = await resolveAgnesProfile(req, res);
    if (!profile) return;
    const { scope, records } = req.body as Record<string, unknown>;
    if (typeof scope !== 'string' || !records || typeof records !== 'object' || Array.isArray(records)) {
      res.status(400).json({ error: 'A valid scope and records object are required.' });
      return;
    }
    const result = await runAgnesModeration({
      scope: scope.slice(0, 120),
      role: profile.role,
      records: records as Record<string, unknown>,
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agnes moderation audit failed';
    res.status(502).json({ error: message });
  }
});

apiRouter.post('/agnes/mediate', async (req, res) => {
  try {
    if (!(await resolveAgnesProfile(req, res))) return;
    const { disputeTitle, disputeCategory, claimDescription, disputedAmountInr,
      attendanceRecords, workRecords, paymentRecords } = req.body as Record<string, unknown>;
    if (typeof disputeTitle !== 'string' || typeof disputeCategory !== 'string' ||
        typeof claimDescription !== 'string' || claimDescription.trim().length < 5) {
      res.status(400).json({ error: 'Complete dispute details are required for mediation.' });
      return;
    }
    const result = await runAgnesMediation({
      disputeTitle: disputeTitle.slice(0, 160),
      disputeCategory: disputeCategory.slice(0, 80),
      claimDescription: claimDescription.slice(0, 2000),
      disputedAmountInr: typeof disputedAmountInr === 'number' ? disputedAmountInr : 0,
      attendanceRecords: Array.isArray(attendanceRecords) ? attendanceRecords.slice(0, 25) : [],
      workRecords: Array.isArray(workRecords) ? workRecords.slice(0, 25) : [],
      paymentRecords: Array.isArray(paymentRecords) ? paymentRecords.slice(0, 25) : [],
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agnes mediation failed';
    res.status(502).json({ error: message });
  }
});

apiRouter.post('/agnes/vision', async (req, res) => {
  try {
    if (!(await resolveAgnesProfile(req, res))) return;
    const { inspectionType, imageBase64, mimeType, claimNote } = req.body as Record<string, unknown>;
    if ((inspectionType !== 'work_proof' && inspectionType !== 'identity_document_assist') ||
        typeof imageBase64 !== 'string' || typeof mimeType !== 'string' || typeof claimNote !== 'string') {
      res.status(400).json({ error: 'Invalid Agnes Vision inspection payload.' });
      return;
    }
    const result = await runAgnesVision({
      inspectionType, imageBase64, mimeType, claimNote: claimNote.slice(0, 500),
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agnes Vision inspection failed';
    res.status(502).json({ error: message });
  }
});
