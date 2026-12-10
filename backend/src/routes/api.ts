import express from 'express';
import { envConfig, getPublicConfigStatus } from '../config/env.ts';
import { isAdminUser, requireFirebaseAuth, verifyFirebaseIdToken } from '../middleware/auth.ts';
import {
  adminUpdateCashDisputeStatus,
  generateWorkerCashOtp,
  getActiveWorkerCashOtpMeta,
  getCashPaymentByIdAuthorized,
  initiateCashPaymentStage1,
  listAllCashPaymentsForAdmin,
  listCashAuditLogsForAdmin,
  listCashPaymentsForBuilder,
  listCashPaymentsForWorker,
  workerConfirmCashPayment,
  workerDisputeCashPayment,
  type CashDisputeStatus,
} from '../services/cashPaymentService.ts';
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
  fetchCallerUserProfile,
} from '../services/firestoreRest.ts';
import {
  askAgnesAssistant,
  checkAgnesUserRateLimit,
  getAgnesProviderStatus,
  runAgnesMediation,
  runAgnesModeration,
  runAgnesVision,
  streamAgnesAssistant,
} from '../services/agnesService.ts';
import { AiServiceError, sanitizeAiErrorMessage, type AiProviderId } from '../services/ai/types.ts';

export const apiRouter = express.Router();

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
      workerLinkedAccountId,
    } = req.body as Record<string, unknown>;

    if (
      typeof internalPaymentId !== 'string' ||
      !/^[a-zA-Z0-9_-]{4,64}$/.test(internalPaymentId) ||
      typeof workerId !== 'string' ||
      !/^[a-zA-Z0-9_-]{4,128}$/.test(workerId) ||
      typeof projectId !== 'string' ||
      !/^[a-zA-Z0-9_-]{4,128}$/.test(projectId) ||
      typeof amountInr !== 'number' ||
      !Number.isFinite(amountInr) ||
      amountInr < 1
    ) {
      res.status(400).json({ error: 'Invalid payment order parameters.' });
      return;
    }

    const orderResult = await createWagePaymentOrder({
      internalPaymentId,
      amountInr,
      workerId,
      contractorId: req.user!.uid,
      projectId,
      workRecordId: typeof workRecordId === 'string' ? workRecordId.slice(0, 128) : undefined,
      workerLinkedAccountId:
        typeof workerLinkedAccountId === 'string' ? workerLinkedAccountId.slice(0, 64) : undefined,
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

// --- Agnes AI Provider-Independent Orchestrator, Streaming, Moderator, Mediator & Vision ---
function enforceAgnesRateLimit(req: express.Request, res: express.Response): boolean {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  const limitCheck = checkAgnesUserRateLimit(uid);
  if (!limitCheck.ok) {
    res.setHeader('Retry-After', String(limitCheck.retryAfterSeconds));
    res.status(429).json({
      code: 'RATE_LIMITED',
      retryAfterSeconds: limitCheck.retryAfterSeconds,
      error: `Too many Agnes AI requests. Please wait ${limitCheck.retryAfterSeconds}s and try again.`,
    });
    return false;
  }
  return true;
}

function sendSanitizedAgnesError(
  res: express.Response,
  err: unknown,
  fallback: string,
): void {
  if (err instanceof AiServiceError) {
    res.status(err.statusCode === 499 ? 499 : err.statusCode).json({
      code: err.code,
      error: sanitizeAiErrorMessage(err.message, fallback),
    });
    return;
  }
  res.status(502).json({
    code: 'UPSTREAM_ERROR',
    error: sanitizeAiErrorMessage(err, fallback),
  });
}

function parseAgnesAssistBody(body: Record<string, unknown>) {
  const { role, userName, message, history, contextSummary, preferredProvider, model } = body;
  if (
    (role !== 'builder' && role !== 'contractor' && role !== 'worker') ||
    typeof message !== 'string' ||
    message.trim().length === 0 ||
    message.length > 2000
  ) {
    return null;
  }

  const safeHistory = Array.isArray(history)
    ? history
        .filter(
          (h): h is { sender: 'user' | 'agnes'; text: string } =>
            Boolean(h) &&
            typeof h === 'object' &&
            ((h as { sender?: string }).sender === 'user' ||
              (h as { sender?: string }).sender === 'agnes') &&
            typeof (h as { text?: string }).text === 'string',
        )
        .slice(-20)
    : [];

  const safePreferredProvider: AiProviderId | undefined =
    preferredProvider === 'agnes' ? 'agnes' : undefined;

  const safeModel =
    typeof model === 'string' && model.trim().length > 0 && model.trim().length <= 80
      ? model.trim()
      : undefined;

  const safeRole: 'builder' | 'contractor' | 'worker' = role;

  return {
    role: safeRole,
    userName: typeof userName === 'string' && userName.trim() ? userName.slice(0, 80) : 'User',
    message: message.trim(),
    history: safeHistory,
    contextSummary:
      contextSummary && typeof contextSummary === 'object' && !Array.isArray(contextSummary)
        ? (contextSummary as Record<string, unknown>)
        : {},
    preferredProvider: safePreferredProvider,
    model: safeModel,
  };
}

apiRouter.get('/agnes/status', (_req, res) => {
  res.json(getAgnesProviderStatus());
});

apiRouter.post('/agnes/assist', async (req, res) => {
  if (!enforceAgnesRateLimit(req, res)) return;
  const parsed = parseAgnesAssistBody((req.body || {}) as Record<string, unknown>);
  if (!parsed) {
    res.status(400).json({ error: 'Valid role and message (max 2000 chars) are required.' });
    return;
  }

  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  try {
    const uid = req.user!.uid;
    const profile = req.authToken
      ? await fetchCallerUserProfile(uid, req.authToken)
      : null;

    const result = await askAgnesAssistant({
      uid,
      role: parsed.role,
      userName: profile?.displayName || parsed.userName,
      organization: profile?.organization || undefined,
      trade: profile?.trade || undefined,
      verificationStatus: profile?.verificationStatus || undefined,
      message: parsed.message,
      history: parsed.history,
      contextSummary: parsed.contextSummary,
      preferredProvider: parsed.preferredProvider,
      model: parsed.model,
      signal: controller.signal,
    });

    if (!res.writableEnded) {
      res.json(result);
    }
  } catch (err) {
    if (!res.writableEnded) {
      sendSanitizedAgnesError(res, err, 'Agnes assistant is temporarily unavailable.');
    }
  } finally {
    res.off('close', onClose);
  }
});

apiRouter.post('/agnes/assist/stream', async (req, res) => {
  if (!enforceAgnesRateLimit(req, res)) return;
  const parsed = parseAgnesAssistBody((req.body || {}) as Record<string, unknown>);
  if (!parsed) {
    res.status(400).json({ error: 'Valid role and message (max 2000 chars) are required.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const writeSseEvent = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  try {
    const uid = req.user!.uid;
    const profile = req.authToken
      ? await fetchCallerUserProfile(uid, req.authToken)
      : null;

    const stream = streamAgnesAssistant({
      uid,
      role: parsed.role,
      userName: profile?.displayName || parsed.userName,
      organization: profile?.organization || undefined,
      trade: profile?.trade || undefined,
      verificationStatus: profile?.verificationStatus || undefined,
      message: parsed.message,
      history: parsed.history,
      contextSummary: parsed.contextSummary,
      preferredProvider: parsed.preferredProvider,
      model: parsed.model,
      signal: controller.signal,
    });

    for await (const event of stream) {
      if (controller.signal.aborted || res.writableEnded) break;
      if (event.type === 'tool') {
        writeSseEvent('tool', { toolName: event.toolName, summary: event.summary });
      } else if (event.type === 'delta') {
        writeSseEvent('delta', { text: event.text });
      } else if (event.type === 'done') {
        writeSseEvent('done', {
          reply: event.fullText,
          model: event.model,
          provider: event.provider,
          toolsUsed: event.toolsUsed,
          timestamp: event.timestamp,
        });
      }
    }
  } catch (err) {
    if (!controller.signal.aborted && !res.writableEnded) {
      const code = err instanceof AiServiceError ? err.code : 'UPSTREAM_ERROR';
      const error = sanitizeAiErrorMessage(
        err,
        'Agnes AI stream was interrupted. Please try again.',
      );
      writeSseEvent('error', { code, error });
    }
  } finally {
    res.off('close', onClose);
    if (!res.writableEnded) {
      res.end();
    }
  }
});

apiRouter.post('/agnes/moderate', async (req, res) => {
  if (!enforceAgnesRateLimit(req, res)) return;
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  try {
    const { scope, role, records } = req.body as Record<string, unknown>;
    if (
      (role !== 'builder' && role !== 'contractor' && role !== 'worker') ||
      typeof scope !== 'string' ||
      !records ||
      typeof records !== 'object'
    ) {
      res.status(400).json({ error: 'Valid scope, role, and records object are required.' });
      return;
    }

    const result = await runAgnesModeration({
      scope: scope.slice(0, 120),
      role,
      records: records as Record<string, unknown>,
      signal: controller.signal,
    });

    if (!res.writableEnded) res.json(result);
  } catch (err) {
    if (!res.writableEnded) {
      sendSanitizedAgnesError(res, err, 'Agnes moderation audit failed.');
    }
  } finally {
    res.off('close', onClose);
  }
});

apiRouter.post('/agnes/mediate', async (req, res) => {
  if (!enforceAgnesRateLimit(req, res)) return;
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  try {
    const {
      disputeTitle,
      disputeCategory,
      claimDescription,
      disputedAmountInr,
      attendanceRecords,
      workRecords,
      paymentRecords,
    } = req.body as Record<string, unknown>;

    if (
      typeof disputeTitle !== 'string' ||
      typeof disputeCategory !== 'string' ||
      typeof claimDescription !== 'string' ||
      claimDescription.trim().length < 5
    ) {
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
      signal: controller.signal,
    });

    if (!res.writableEnded) res.json(result);
  } catch (err) {
    if (!res.writableEnded) {
      sendSanitizedAgnesError(res, err, 'Agnes mediation failed.');
    }
  } finally {
    res.off('close', onClose);
  }
});

apiRouter.post('/agnes/vision', async (req, res) => {
  if (!enforceAgnesRateLimit(req, res)) return;
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  try {
    const { inspectionType, imageBase64, mimeType, claimNote } = req.body as Record<
      string,
      unknown
    >;

    if (
      (inspectionType !== 'work_proof' && inspectionType !== 'identity_document_assist') ||
      typeof imageBase64 !== 'string' ||
      typeof mimeType !== 'string' ||
      typeof claimNote !== 'string'
    ) {
      res.status(400).json({ error: 'Invalid Agnes Vision inspection payload.' });
      return;
    }

    const result = await runAgnesVision({
      inspectionType,
      imageBase64,
      mimeType,
      claimNote: claimNote.slice(0, 500),
      signal: controller.signal,
    });

    if (!res.writableEnded) res.json(result);
  } catch (err) {
    if (!res.writableEnded) {
      sendSanitizedAgnesError(res, err, 'Agnes Vision inspection failed.');
    }
  } finally {
    res.off('close', onClose);
  }
});

// --- Two-Stage Cash Payment Verification System (Separate from Login & Attendance OTPs) ---

function resolveAuthorizedWorkerScope(
  req: express.Request,
  requestedWorkerId?: unknown,
): { ok: true; workerId: string } | { ok: false; statusCode: number; error: string } {
  const callerUid = req.user!.uid;
  const raw = typeof requestedWorkerId === 'string' ? requestedWorkerId.trim() : '';
  if (!raw || raw === callerUid) {
    return { ok: true, workerId: callerUid };
  }
  // In non-production judge/demo preview, allow a user to scope demo worker personas
  // strictly inside their own authenticated UID namespace (`${uid}::*`).
  if (envConfig.nodeEnv !== 'production' && raw.startsWith(`${callerUid}::`) && raw.length <= 160) {
    return { ok: true, workerId: raw };
  }
  return {
    ok: false,
    statusCode: 403,
    error: 'You are only authorized to access cash payment OTPs and records for your own worker account.',
  };
}

// Worker-side: Generate a single-use 6-digit cash payment OTP bound exclusively to this worker
apiRouter.post('/cash-payments/worker-otp/generate', async (req, res) => {
  const { workerId, workerName } = (req.body || {}) as Record<string, unknown>;
  const scope = resolveAuthorizedWorkerScope(req, workerId);
  if (!scope.ok) {
    res.status(scope.statusCode).json({ ok: false, code: 'ACCESS_DENIED', error: scope.error });
    return;
  }

  // In production, reject builders attempting to generate worker cash OTPs
  if (envConfig.nodeEnv === 'production' && req.user!.authMode === 'firebase' && req.authToken) {
    const profile = await fetchCallerUserProfile(req.user!.uid, req.authToken);
    if (profile && profile.accountType !== 'worker') {
      res.status(403).json({
        ok: false,
        code: 'WORKER_ROLE_REQUIRED',
        error: 'Only authenticated workers may generate cash payment verification OTPs.',
      });
      return;
    }
  }

  const resolvedName =
    typeof workerName === 'string' && workerName.trim()
      ? workerName.trim().slice(0, 100)
      : req.user!.name || 'Assigned Worker';

  const result = generateWorkerCashOtp({
    workerId: scope.workerId,
    workerName: resolvedName,
    actorUid: req.user!.uid,
  });

  res.status(201).json(result);
});

// Worker-side: Check active cash OTP metadata (never exposes another worker's OTP or plaintext code)
apiRouter.get('/cash-payments/worker-otp/active', (req, res) => {
  const scope = resolveAuthorizedWorkerScope(req, req.query.workerId);
  if (!scope.ok) {
    res.status(scope.statusCode).json({ ok: false, code: 'ACCESS_DENIED', error: scope.error });
    return;
  }
  const meta = getActiveWorkerCashOtpMeta(scope.workerId);
  res.json({ ok: true, activeOtp: meta });
});

// Worker-side: List authenticated worker's cash payment transactions & Stage 2 confirmation status
apiRouter.get('/cash-payments/worker', (req, res) => {
  const scope = resolveAuthorizedWorkerScope(req, req.query.workerId);
  if (!scope.ok) {
    res.status(scope.statusCode).json({ ok: false, code: 'ACCESS_DENIED', error: scope.error });
    return;
  }
  const transactions = listCashPaymentsForWorker(scope.workerId);
  res.json({ ok: true, transactions });
});

// Builder-side: List authenticated builder's initiated cash payment transactions
apiRouter.get('/cash-payments/builder', (req, res) => {
  const transactions = listCashPaymentsForBuilder(req.user!.uid);
  res.json({ ok: true, transactions });
});

// Builder-side Stage 1: Verify selected worker's 6-digit OTP and initiate cash payment
apiRouter.post('/cash-payments/initiate', async (req, res) => {
  const {
    workerId,
    workerName,
    workerPhone,
    siteId,
    siteName,
    amountInr,
    otpCode,
    idempotencyKey,
    builderName,
  } = (req.body || {}) as Record<string, unknown>;

  if (
    typeof workerId !== 'string' ||
    !workerId.trim() ||
    typeof siteId !== 'string' ||
    !siteId.trim() ||
    typeof siteName !== 'string' ||
    !siteName.trim() ||
    typeof workerPhone !== 'string' ||
    !workerPhone.trim() ||
    typeof otpCode !== 'string' ||
    !/^\d{6}$/.test(otpCode.trim()) ||
    typeof amountInr !== 'number' ||
    !Number.isFinite(amountInr) ||
    amountInr < 1
  ) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_REQUEST',
      error:
        'Provide a valid worker, worker phone number, site, payment amount (₹), and the 6-digit OTP displayed in the worker portal.',
    });
    return;
  }

  let authoritativeBuilderName =
    typeof builderName === 'string' && builderName.trim()
      ? builderName.trim().slice(0, 100)
      : req.user!.name || 'Site Builder';

  if (req.user!.authMode === 'firebase' && req.authToken) {
    const profile = await fetchCallerUserProfile(req.user!.uid, req.authToken);
    if (profile) {
      if (envConfig.nodeEnv === 'production' && profile.accountType !== 'builder') {
        res.status(403).json({
          ok: false,
          code: 'BUILDER_ROLE_REQUIRED',
          error: 'Only authorized builders may initiate cash wage payments.',
        });
        return;
      }
      authoritativeBuilderName = profile.displayName || profile.organization || authoritativeBuilderName;
    }
  }

  try {
    const result = initiateCashPaymentStage1({
      builderId: req.user!.uid,
      builderName: authoritativeBuilderName,
      workerId: workerId.trim().slice(0, 160),
      workerName:
        typeof workerName === 'string' && workerName.trim()
          ? workerName.trim().slice(0, 100)
          : 'Site Worker',
      workerPhoneRaw: workerPhone.trim(),
      siteId: siteId.trim().slice(0, 128),
      siteName: siteName.trim().slice(0, 140),
      amountInr,
      otpCode: otpCode.trim(),
      idempotencyKey:
        typeof idempotencyKey === 'string' && idempotencyKey.trim()
          ? idempotencyKey.trim().slice(0, 128)
          : undefined,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        ok: false,
        code: result.codeError,
        remainingAttempts: result.remainingAttempts,
        retryAfterSeconds: result.retryAfterSeconds,
        error: result.error,
      });
      return;
    }

    res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'CASH_PAYMENT_ERROR',
      error: err instanceof Error ? err.message : 'Unable to initiate cash payment right now.',
    });
  }
});

// Admin Portal: Inspect all cash transactions, filter by status, view SMS delivery status & disputes
apiRouter.get('/cash-payments/admin/transactions', (req, res) => {
  if (!isAdminUser(req.user)) {
    res.status(403).json({
      ok: false,
      code: 'ADMIN_REQUIRED',
      error: 'Administrator authorization is required to view all cash payment transactions.',
    });
    return;
  }
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
  const data = listAllCashPaymentsForAdmin(statusFilter);
  res.json({ ok: true, ...data });
});

// Admin Portal: View full cash payment audit history
apiRouter.get('/cash-payments/admin/audit-logs', (req, res) => {
  if (!isAdminUser(req.user)) {
    res.status(403).json({
      ok: false,
      code: 'ADMIN_REQUIRED',
      error: 'Administrator authorization is required to view cash payment audit logs.',
    });
    return;
  }
  const txId = typeof req.query.transactionId === 'string' ? req.query.transactionId : undefined;
  const logs = listCashAuditLogsForAdmin(txId);
  res.json({ ok: true, logs });
});

// Admin Portal: Update cash dispute investigation status
apiRouter.post('/cash-payments/admin/disputes/:disputeId/status', (req, res) => {
  if (!isAdminUser(req.user)) {
    res.status(403).json({
      ok: false,
      code: 'ADMIN_REQUIRED',
      error: 'Administrator authorization is required to update cash payment disputes.',
    });
    return;
  }
  const { status, resolutionNote } = (req.body || {}) as Record<string, unknown>;
  if (status !== 'OPEN' && status !== 'UNDER_INVESTIGATION' && status !== 'RESOLVED') {
    res.status(400).json({ ok: false, error: 'Valid dispute status is required.' });
    return;
  }
  const result = adminUpdateCashDisputeStatus({
    disputeId: req.params.disputeId,
    status: status as CashDisputeStatus,
    resolutionNote: typeof resolutionNote === 'string' ? resolutionNote : undefined,
    adminUid: req.user!.uid,
  });
  if (!result.ok) {
    res.status(result.statusCode).json({ ok: false, error: result.error });
    return;
  }
  res.json(result);
});

// Authorized single cash payment lookup (strictly builder, assigned worker, or admin)
apiRouter.get('/cash-payments/:id', (req, res) => {
  const result = getCashPaymentByIdAuthorized({
    transactionId: req.params.id,
    callerUid: req.user!.uid,
    isAdmin: isAdminUser(req.user),
  });
  if (!result.ok) {
    res.status(result.statusCode).json({ ok: false, code: result.codeError, error: result.error });
    return;
  }
  res.json(result);
});

// Worker-side Stage 2: Confirm receipt ("YES, I RECEIVED THE PAYMENT")
apiRouter.post('/cash-payments/:id/confirm', (req, res) => {
  const { workerId } = (req.body || {}) as Record<string, unknown>;
  const scope = resolveAuthorizedWorkerScope(req, workerId);
  if (!scope.ok) {
    res.status(scope.statusCode).json({ ok: false, code: 'ACCESS_DENIED', error: scope.error });
    return;
  }

  const result = workerConfirmCashPayment({
    transactionId: req.params.id,
    workerUid: scope.workerId,
  });
  if (!result.ok) {
    res.status(result.statusCode).json({ ok: false, code: result.codeError, error: result.error });
    return;
  }
  res.json(result);
});

// Worker-side Stage 2: Dispute non-receipt ("NO, I DID NOT RECEIVE THE PAYMENT")
apiRouter.post('/cash-payments/:id/dispute', (req, res) => {
  const { workerId, reason } = (req.body || {}) as Record<string, unknown>;
  const scope = resolveAuthorizedWorkerScope(req, workerId);
  if (!scope.ok) {
    res.status(scope.statusCode).json({ ok: false, code: 'ACCESS_DENIED', error: scope.error });
    return;
  }

  const result = workerDisputeCashPayment({
    transactionId: req.params.id,
    workerUid: scope.workerId,
    reason: typeof reason === 'string' ? reason : undefined,
  });
  if (!result.ok) {
    res.status(result.statusCode).json({ ok: false, code: result.codeError, error: result.error });
    return;
  }
  res.json(result);
});

