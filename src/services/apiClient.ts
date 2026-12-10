import { auth } from './firebase';
import type {
  AccountRole,
  ActiveWorkerCashOtpMeta,
  AgnesMediationResult,
  AgnesModerationResult,
  AgnesVisionResult,
  CashDisputeStatus,
  CashPaymentAuditLogDto,
  CashPaymentStatus,
  CashPaymentTransactionDto,
  SystemConfigStatus,
  WorkerCashOtpResponse,
} from '../types';

// Ephemeral in-memory Bearer token for verified Twilio Phone OTP sessions.
// Never persisted to localStorage or sessionStorage.
let inMemoryPhoneSessionToken: string | null = null;

export function setPhoneSessionToken(token: string | null): void {
  inMemoryPhoneSessionToken = token && token.trim() ? token.trim() : null;
}

export function getPhoneSessionToken(): string | null {
  return inMemoryPhoneSessionToken;
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }
  if (inMemoryPhoneSessionToken) {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${inMemoryPhoneSessionToken}`,
    };
  }
  throw new Error('Please sign in before calling protected Bhritak Bandhu APIs.');
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson
    ? ((await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null)
    : null;

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }

  if (!data || typeof data !== 'object') {
    throw new Error(
      'Payment/API backend did not return a valid JSON response. Verify the server is running and configured.',
    );
  }

  return data;
}

export async function fetchSystemConfigStatus(): Promise<SystemConfigStatus> {
  const res = await fetch('/api/system/config-status');
  return parseJsonResponse<SystemConfigStatus>(res);
}

export async function createRazorpayOrderApi(payload: {
  internalPaymentId: string;
  amountInr: number;
  workerId: string;
  projectId: string;
  workRecordId?: string;
  workerLinkedAccountId?: string;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/payments/create-order', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const result = await parseJsonResponse<{
    configured: true;
    orderId: string;
    amountPaise: number;
    amountInr: number;
    currency: string;
    keyId: string;
    receipt: string;
    routeTransferMode: string;
    createdAt: string;
  }>(res);
  if (!result.orderId || !result.keyId) {
    throw new Error(
      'Razorpay order could not be created (missing order ID or key ID). Check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.',
    );
  }
  return result;
}

export async function verifyRazorpaySignatureApi(payload: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  expectedAmountInr: number;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/payments/verify-signature', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    configured: true;
    verified: boolean;
    status: 'Successful' | 'Processing' | 'Pending' | 'Failed' | 'Refunded' | 'Under Review';
    razorpayStatus: string;
    method: string;
    transactionReference: string;
    verificationHash: string;
    reconciledAt: string;
  }>(res);
}

export async function fetchRouteArchitectureApi() {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/payments/route-architecture', { headers });
  return parseJsonResponse<{
    architecture: {
      routeEnabled: boolean;
      collectionGatewayConfigured: boolean;
      webhookConfigured: boolean;
      model: string;
      distinctionNote: string;
      requiredEnvVars: string[];
    };
    recentWebhooks: {
      id: string;
      event: string;
      orderId: string | null;
      paymentId: string | null;
      mappedStatus: string;
      verified: boolean;
      receivedAt: string;
    }[];
  }>(res);
}

export async function loginOtpPreflightApi(phone: string) {
  const res = await fetch('/api/auth/login-otp/preflight', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
  return parseJsonResponse<{
    ok: true;
    phoneE164: string;
    maskedPhone: string;
    resendAfterSeconds: number;
  }>(res);
}

export async function loginOtpVerifyGuardApi(phone: string) {
  const res = await fetch('/api/auth/login-otp/verify-guard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
  return parseJsonResponse<{
    ok: true;
    remainingAttemptsInWindow: number;
  }>(res);
}

async function getOptionalAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }
  if (inMemoryPhoneSessionToken) {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${inMemoryPhoneSessionToken}`,
    };
  }
  return { 'Content-Type': 'application/json' };
}

export async function sendServerLoginOtpApi(phone: string) {
  const res = await fetch('/api/auth/login-otp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
  return parseJsonResponse<{
    ok: true;
    sessionId: string;
    phoneE164: string;
    maskedPhone: string;
    deliveryChannel: string;
    provider: string;
    messageSid?: string;
    expiresAt: string;
    ttlSeconds: number;
    resendAfterSeconds: number;
    isDemoFixedOtp?: boolean;
    message: string;
  }>(res);
}

export async function verifyServerLoginOtpApi(payload: {
  sessionId: string;
  phone: string;
  code: string;
}) {
  const res = await fetch('/api/auth/login-otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    verified: true;
    phoneE164: string;
    maskedPhone: string;
    verifiedAt: string;
    verificationProof: string;
    sessionToken: string;
    authMode: 'twilio_demo_fixed_otp' | 'twilio_sms_otp';
    user: {
      uid: string;
      phoneNumber: string;
      maskedPhone: string;
      displayName: string;
      authMode: 'twilio_demo_fixed_otp' | 'twilio_sms_otp';
    };
  }>(res);
}

export async function sendTwilioVerifyOtpApi(payload: {
  phone: string;
  purpose?: 'registration' | 'login';
  role?: AccountRole;
}) {
  const headers = await getOptionalAuthHeaders();
  const res = await fetch('/api/verify-otp/send', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    ok: true;
    challengeId: string;
    phoneE164: string;
    maskedPhone: string;
    channel: 'sms';
    status: string;
    phoneVerified: false;
    resendAfterSeconds: number;
    expiresAt: string;
    message: string;
  }>(res);
}

export async function checkTwilioVerifyOtpApi(payload: {
  phone: string;
  code: string;
  challengeId?: string;
  purpose?: 'registration' | 'login';
  role?: AccountRole;
}) {
  const headers = await getOptionalAuthHeaders();
  const res = await fetch('/api/verify-otp/check', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    verified: true;
    status: 'approved';
    phoneE164: string;
    maskedPhone: string;
    verifiedAt: string;
    verificationToken: string;
    attestationHash: string;
    expiresAt: string;
  }>(res);
}

export async function confirmRegistrationPhoneProofApi(payload: {
  phone: string;
  role: AccountRole;
  verificationToken?: string;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/auth/registration/complete-phone-verification', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    trusted: true;
    source: 'twilio_verify' | 'firebase_phone_auth';
    phoneE164: string;
    maskedPhone: string;
    phoneVerified: true;
    phoneVerifiedAt: string;
    phoneVerificationAttestation: string;
  }>(res);
}

export interface PendingAttendanceOtpSummary {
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
}

export async function listPendingWorkOtpsApi() {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/otp/pending', { headers });
  return parseJsonResponse<{ pending: PendingAttendanceOtpSummary[] }>(res);
}

export async function generateWorkOtpApi(payload: {
  workEventId: string;
  workerId: string;
  workerName?: string;
  assignmentId: string;
  projectId: string;
  projectName?: string;
  builderId?: string;
  dateKey: string;
  shiftType?: 'Full Day' | 'Half Day' | 'Overtime';
  dailyWageInr?: number;
  workerPhone?: string;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/otp/generate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    ok: true;
    otpId: string;
    workEventId: string;
    assignmentId: string;
    projectId: string;
    workerId: string;
    workerName: string;
    dateKey: string;
    maskedDestination: string;
    deliveryChannel: string;
    delivered: true;
    expiresAt: string;
    ttlSeconds: number;
    resendAfterSeconds: number;
  }>(res);
}

export async function verifyWorkOtpApi(payload: {
  otpId?: string;
  code: string;
  workEventId: string;
  assignmentId: string;
  projectId: string;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/otp/verify', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    verified: true;
    verifiedAt: string;
    attestationHash: string;
    workEventId: string;
    assignmentId: string;
    projectId: string;
    workerId: string;
    dateKey: string;
  }>(res);
}

export async function initiateVerificationOtpApi(payload: {
  documentType: 'Aadhaar (eKYC Ref)' | 'Voter ID' | 'e-Shram Card' | 'PAN';
  maskedLast4: string;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/verification/initiate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    devMockMode: boolean;
    providerConfigured: boolean;
    sessionId?: string;
    maskedDestination?: string;
    expiresAt?: string;
    notice?: string;
    message?: string;
  }>(res);
}

export async function confirmVerificationOtpApi(payload: { sessionId: string; code: string }) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/verification/confirm-otp', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    verified: true;
    devMockMode: boolean;
    recommendedStatus: 'Under Review';
    verifiedAt: string;
    note: string;
  }>(res);
}

export async function askAgnesApi(payload: {
  role: AccountRole;
  userName: string;
  message: string;
  history: { sender: 'user' | 'agnes'; text: string }[];
  contextSummary: Record<string, unknown>;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/agnes/assist', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    reply: string;
    model: string;
    provider?: string;
    toolsUsed?: string[];
    timestamp: string;
  }>(res);
}

export interface AgnesStreamDonePayload {
  reply: string;
  model: string;
  provider?: string;
  toolsUsed?: string[];
  timestamp: string;
}

export interface AgnesStreamCallbacks {
  onTool?: (tool: { toolName: string; summary?: string }) => void;
  onDelta?: (deltaText: string) => void;
  onDone?: (payload: AgnesStreamDonePayload) => void;
  onError?: (err: { code?: string; error: string }) => void;
}

export async function streamAgnesApi(
  payload: {
    role: AccountRole;
    userName: string;
    message: string;
    history: { sender: 'user' | 'agnes'; text: string }[];
    contextSummary: Record<string, unknown>;
  },
  callbacks: AgnesStreamCallbacks,
  signal?: AbortSignal,
): Promise<AgnesStreamDonePayload | null> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/agnes/assist/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? ((await res.json().catch(() => null)) as { error?: string; code?: string } | null)
      : null;
    const err = new Error(
      data?.error || `Agnes request failed (${res.status}). Please try again.`,
    ) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }

  if (!res.body) {
    throw new Error('Agnes streaming response body was unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let donePayload: AgnesStreamDonePayload | null = null;
  let streamError: string | null = null;

  const processFrame = (rawFrame: string) => {
    const lines = rawFrame.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'tool') {
      callbacks.onTool?.({
        toolName: String(parsed.toolName || ''),
        summary: typeof parsed.summary === 'string' ? parsed.summary : undefined,
      });
    } else if (eventName === 'delta') {
      const text = typeof parsed.text === 'string' ? parsed.text : '';
      if (text) callbacks.onDelta?.(text);
    } else if (eventName === 'done') {
      donePayload = {
        reply: typeof parsed.reply === 'string' ? parsed.reply : '',
        model: typeof parsed.model === 'string' ? parsed.model : '',
        provider: typeof parsed.provider === 'string' ? parsed.provider : 'agnes',
        toolsUsed: Array.isArray(parsed.toolsUsed)
          ? parsed.toolsUsed.map((t) => String(t))
          : [],
        timestamp:
          typeof parsed.timestamp === 'string' ? parsed.timestamp : new Date().toISOString(),
      };
      callbacks.onDone?.(donePayload);
    } else if (eventName === 'error') {
      const msg =
        typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error
          : 'Agnes encountered an error while generating a response.';
      const code = typeof parsed.code === 'string' ? parsed.code : undefined;
      streamError = msg;
      callbacks.onError?.({ code, error: msg });
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        if (frame.trim()) processFrame(frame);
      }
    }

    const trailing = buffer + decoder.decode();
    if (trailing.trim()) {
      processFrame(trailing);
    }
  } finally {
    reader.releaseLock();
  }

  if (streamError && !donePayload) {
    throw new Error(streamError);
  }

  return donePayload;
}

export async function runAgnesModerationApi(payload: {
  scope: string;
  role: AccountRole;
  records: Record<string, unknown>;
}): Promise<AgnesModerationResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/agnes/moderate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AgnesModerationResult>(res);
}

export async function runAgnesMediationApi(payload: {
  disputeTitle: string;
  disputeCategory: string;
  claimDescription: string;
  disputedAmountInr: number;
  attendanceRecords: unknown[];
  workRecords: unknown[];
  paymentRecords: unknown[];
}): Promise<AgnesMediationResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/agnes/mediate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AgnesMediationResult>(res);
}

export async function runAgnesVisionApi(payload: {
  inspectionType: 'work_proof' | 'identity_document_assist';
  imageBase64: string;
  mimeType: string;
  claimNote: string;
}): Promise<AgnesVisionResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/agnes/vision', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AgnesVisionResult>(res);
}

// ---------------------------------------------------------------------------
// Two-Stage Cash Payment Verification APIs
// ---------------------------------------------------------------------------

export async function generateWorkerCashOtpApi(payload?: {
  workerId?: string;
  workerName?: string;
}): Promise<WorkerCashOtpResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cash-payments/worker-otp/generate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload || {}),
  });
  return parseJsonResponse<WorkerCashOtpResponse>(res);
}

export async function getActiveWorkerCashOtpApi(
  workerId?: string,
): Promise<{ activeOtp: ActiveWorkerCashOtpMeta | null }> {
  const headers = await getAuthHeaders();
  const qs = workerId ? `?workerId=${encodeURIComponent(workerId)}` : '';
  const res = await fetch(`/api/cash-payments/worker-otp/active${qs}`, { headers });
  return parseJsonResponse<{ activeOtp: ActiveWorkerCashOtpMeta | null }>(res);
}

export async function initiateCashPaymentApi(payload: {
  workerId: string;
  workerName: string;
  workerPhone: string;
  builderName?: string;
  siteId: string;
  siteName: string;
  amountInr: number;
  otpCode: string;
  idempotencyKey: string;
}): Promise<{
  ok: true;
  idempotentReplay: boolean;
  message: string;
  transaction: CashPaymentTransactionDto;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cash-payments/initiate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{
    ok: true;
    idempotentReplay: boolean;
    message: string;
    transaction: CashPaymentTransactionDto;
  }>(res);
}

export async function listWorkerCashPaymentsApi(
  workerId?: string,
): Promise<{ transactions: CashPaymentTransactionDto[] }> {
  const headers = await getAuthHeaders();
  const qs = workerId ? `?workerId=${encodeURIComponent(workerId)}` : '';
  const res = await fetch(`/api/cash-payments/worker${qs}`, { headers });
  return parseJsonResponse<{ transactions: CashPaymentTransactionDto[] }>(res);
}

export async function listBuilderCashPaymentsApi(): Promise<{
  transactions: CashPaymentTransactionDto[];
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/cash-payments/builder', { headers });
  return parseJsonResponse<{ transactions: CashPaymentTransactionDto[] }>(res);
}

export async function confirmCashPaymentApi(
  transactionId: string,
  workerId?: string,
): Promise<{ ok: true; message: string; transaction: CashPaymentTransactionDto }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/cash-payments/${encodeURIComponent(transactionId)}/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ workerId }),
  });
  return parseJsonResponse<{ ok: true; message: string; transaction: CashPaymentTransactionDto }>(
    res,
  );
}

export async function disputeCashPaymentApi(
  transactionId: string,
  reason: string,
  workerId?: string,
): Promise<{ ok: true; message: string; transaction: CashPaymentTransactionDto }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/cash-payments/${encodeURIComponent(transactionId)}/dispute`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason, workerId }),
  });
  return parseJsonResponse<{ ok: true; message: string; transaction: CashPaymentTransactionDto }>(
    res,
  );
}

export async function listAdminCashPaymentsApi(status?: CashPaymentStatus): Promise<{
  transactions: CashPaymentTransactionDto[];
  summary: {
    total: number;
    awaitingConfirmation: number;
    confirmed: number;
    disputed: number;
    noResponse: number;
    totalAmountInr: number;
  };
}> {
  const headers = await getAuthHeaders();
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(`/api/cash-payments/admin/transactions${qs}`, { headers });
  return parseJsonResponse<{
    transactions: CashPaymentTransactionDto[];
    summary: {
      total: number;
      awaitingConfirmation: number;
      confirmed: number;
      disputed: number;
      noResponse: number;
      totalAmountInr: number;
    };
  }>(res);
}

export async function listAdminCashAuditLogsApi(
  transactionId?: string,
): Promise<{ logs: CashPaymentAuditLogDto[] }> {
  const headers = await getAuthHeaders();
  const qs = transactionId ? `?transactionId=${encodeURIComponent(transactionId)}` : '';
  const res = await fetch(`/api/cash-payments/admin/audit-logs${qs}`, { headers });
  return parseJsonResponse<{ logs: CashPaymentAuditLogDto[] }>(res);
}

export async function updateAdminCashDisputeApi(
  disputeId: string,
  status: CashDisputeStatus,
  resolutionNote?: string,
): Promise<{ ok: true; disputeId: string; status: CashDisputeStatus }> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/cash-payments/admin/disputes/${encodeURIComponent(disputeId)}/status`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ status, resolutionNote }),
    },
  );
  return parseJsonResponse<{ ok: true; disputeId: string; status: CashDisputeStatus }>(res);
}
