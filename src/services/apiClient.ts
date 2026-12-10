import { auth } from './firebase';
import type {
  AccountRole,
  AgnesMediationResult,
  AgnesModerationResult,
  AgnesVisionResult,
  SystemConfigStatus,
} from '../types';

async function getAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in before calling protected Bhritak Bandhu APIs.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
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
  if (!user) {
    return { 'Content-Type': 'application/json' };
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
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
  return parseJsonResponse<{ reply: string; model: string; timestamp: string }>(res);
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
