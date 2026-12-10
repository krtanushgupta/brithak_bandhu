import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { envConfig } from '../config/env.ts';

export type PaymentLifecycleStatus =
  | 'Created'
  | 'Pending'
  | 'Processing'
  | 'Successful'
  | 'Failed'
  | 'Refunded'
  | 'Under Review';

export interface CreateOrderInput {
  internalPaymentId: string;
  amountInr: number;
  workerId: string;
  contractorId: string;
  projectId: string;
  workRecordId?: string;
  workerLinkedAccountId?: string;
}

export interface WebhookAuditRecord {
  id: string;
  event: string;
  orderId: string | null;
  paymentId: string | null;
  mappedStatus: PaymentLifecycleStatus;
  verified: boolean;
  receivedAt: string;
}

const recentWebhookAudit: WebhookAuditRecord[] = [];
const MAX_AUDIT_BUFFER = 50;

export function getMissingRazorpayVars(requireWebhook = envConfig.razorpayRouteEnabled): string[] {
  const missing: string[] = [];
  if (!envConfig.razorpayKeyId) missing.push('RAZORPAY_KEY_ID');
  if (!envConfig.razorpayKeySecret) missing.push('RAZORPAY_KEY_SECRET');
  if (requireWebhook && !envConfig.razorpayWebhookSecret) {
    missing.push('RAZORPAY_WEBHOOK_SECRET');
  }
  return missing;
}

function getRazorpayClient(): Razorpay | null {
  if (!envConfig.razorpayKeyId || !envConfig.razorpayKeySecret) {
    return null;
  }
  return new Razorpay({
    key_id: envConfig.razorpayKeyId,
    key_secret: envConfig.razorpayKeySecret,
  });
}

export function mapRazorpayStatusToLifecycle(rzpStatus: string | undefined): PaymentLifecycleStatus {
  switch ((rzpStatus || '').toLowerCase()) {
    case 'captured':
      return 'Successful';
    case 'authorized':
      return 'Processing';
    case 'created':
      return 'Pending';
    case 'failed':
      return 'Failed';
    case 'refunded':
      return 'Refunded';
    default:
      return 'Under Review';
  }
}

export async function createWagePaymentOrder(input: CreateOrderInput) {
  if (envConfig.razorpayRouteEnabled) {
    const missingRouteVars = getMissingRazorpayVars(true);
    if (missingRouteVars.length > 0) {
      return {
        configured: false as const,
        missingVars: missingRouteVars,
        error: `Razorpay Route is enabled (RAZORPAY_ROUTE_ENABLED=true), but required server environment variables are missing: ${missingRouteVars.join(', ')}.`,
      };
    }
  }

  const client = getRazorpayClient();
  if (!client) {
    const missingGatewayVars = getMissingRazorpayVars(false);
    return {
      configured: false as const,
      missingVars: missingGatewayVars,
      error: `Razorpay is not configured on the server (missing: ${missingGatewayVars.join(', ')}). Razorpay is optional while RAZORPAY_ROUTE_ENABLED=false; add Test or Live keys in server environment variables to create real payment orders.`,
    };
  }

  const amountPaise = Math.round(input.amountInr * 100);
  if (!Number.isFinite(amountPaise) || amountPaise < 100 || amountPaise > 50_000_000) {
    throw new Error('Wage amount must be between ₹1 and ₹5,00,000.');
  }

  const orderPayload: Record<string, unknown> = {
    amount: amountPaise,
    currency: 'INR',
    receipt: input.internalPaymentId.slice(0, 40),
    notes: {
      internalPaymentId: input.internalPaymentId,
      workerId: input.workerId,
      contractorId: input.contractorId,
      projectId: input.projectId,
      workRecordId: input.workRecordId || '',
      platform: 'BhritakBandhu',
    },
  };

  // Razorpay Route linked-account disbursement architecture (only active when enabled & account linked)
  let routeTransferMode: 'route_linked_account' | 'collection_pending_route_onboarding' =
    'collection_pending_route_onboarding';

  if (envConfig.razorpayRouteEnabled && input.workerLinkedAccountId) {
    orderPayload.transfers = [
      {
        account: input.workerLinkedAccountId,
        amount: amountPaise,
        currency: 'INR',
        notes: {
          purpose: 'worker_wage_disbursement',
          workerId: input.workerId,
          internalPaymentId: input.internalPaymentId,
        },
        on_hold: false,
      },
    ];
    routeTransferMode = 'route_linked_account';
  }

  const order = await client.orders.create(
    orderPayload as unknown as Parameters<typeof client.orders.create>[0],
  );

  return {
    configured: true as const,
    orderId: order.id,
    amountPaise: Number(order.amount),
    amountInr: Number(order.amount) / 100,
    currency: order.currency,
    keyId: envConfig.razorpayKeyId,
    receipt: order.receipt,
    routeTransferMode,
    createdAt: new Date().toISOString(),
  };
}

export async function verifyAndReconcileRazorpayPayment(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  expectedAmountInr: number;
}) {
  const client = getRazorpayClient();
  if (!client || !envConfig.razorpayKeySecret) {
    return {
      configured: false as const,
      verified: false,
      status: 'Under Review' as PaymentLifecycleStatus,
      error: 'Razorpay credentials are not configured on the server.',
    };
  }

  const expectedSignature = crypto
    .createHmac('sha256', envConfig.razorpayKeySecret)
    .update(`${params.razorpayOrderId}|${params.razorpayPaymentId}`)
    .digest('hex');

  const sigBuf = Buffer.from(params.razorpaySignature, 'utf-8');
  const expBuf = Buffer.from(expectedSignature, 'utf-8');

  const signatureMatches =
    sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

  if (!signatureMatches) {
    return {
      configured: true as const,
      verified: false,
      status: 'Under Review' as PaymentLifecycleStatus,
      error: 'Payment signature verification failed. Transaction flagged for audit.',
    };
  }

  // Server-side reconciliation against Razorpay Payments API (never trust frontend callback alone)
  const fetchedPayment = await client.payments.fetch(params.razorpayPaymentId);
  const fetchedOrderId = fetchedPayment.order_id;
  const fetchedAmountPaise = Number(fetchedPayment.amount);
  const expectedPaise = Math.round(params.expectedAmountInr * 100);

  if (fetchedOrderId !== params.razorpayOrderId || fetchedAmountPaise !== expectedPaise) {
    return {
      configured: true as const,
      verified: false,
      status: 'Under Review' as PaymentLifecycleStatus,
      error: 'Reconciled payment order ID or amount does not match internal wage record.',
    };
  }

  const reconciledStatus = mapRazorpayStatusToLifecycle(fetchedPayment.status);
  const verificationHash = crypto
    .createHash('sha256')
    .update(`${params.razorpayOrderId}:${params.razorpayPaymentId}:${reconciledStatus}:${fetchedAmountPaise}`)
    .digest('hex')
    .slice(0, 24);

  return {
    configured: true as const,
    verified: true,
    status: reconciledStatus,
    razorpayStatus: fetchedPayment.status,
    method: fetchedPayment.method || 'unknown',
    transactionReference:
      (fetchedPayment.acquirer_data as Record<string, string> | undefined)?.rrn ||
      (fetchedPayment.acquirer_data as Record<string, string> | undefined)?.upi_transaction_id ||
      fetchedPayment.id,
    verificationHash,
    reconciledAt: new Date().toISOString(),
  };
}

export function verifyRazorpayWebhook(rawBody: Buffer, signatureHeader: string) {
  if (!envConfig.razorpayWebhookSecret) {
    return {
      configured: false as const,
      valid: false,
      error: 'RAZORPAY_WEBHOOK_SECRET is not configured.',
    };
  }

  const expected = crypto
    .createHmac('sha256', envConfig.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex');

  const actualBuf = Buffer.from(signatureHeader, 'utf-8');
  const expectedBuf = Buffer.from(expected, 'utf-8');
  const valid =
    actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);

  if (!valid) {
    return { configured: true as const, valid: false, error: 'Invalid webhook signature.' };
  }

  const payload = JSON.parse(rawBody.toString('utf-8')) as {
    event?: string;
    payload?: {
      payment?: { entity?: { id?: string; order_id?: string; status?: string } };
      refund?: { entity?: { id?: string; payment_id?: string } };
    };
  };

  const eventName = payload.event || 'unknown';
  const paymentEntity = payload.payload?.payment?.entity;
  const mappedStatus: PaymentLifecycleStatus =
    eventName === 'payment.captured'
      ? 'Successful'
      : eventName === 'payment.failed'
        ? 'Failed'
        : eventName === 'refund.processed'
          ? 'Refunded'
          : mapRazorpayStatusToLifecycle(paymentEntity?.status);

  const auditEntry: WebhookAuditRecord = {
    id: crypto.randomUUID(),
    event: eventName,
    orderId: paymentEntity?.order_id || null,
    paymentId: paymentEntity?.id || payload.payload?.refund?.entity?.payment_id || null,
    mappedStatus,
    verified: true,
    receivedAt: new Date().toISOString(),
  };

  recentWebhookAudit.unshift(auditEntry);
  if (recentWebhookAudit.length > MAX_AUDIT_BUFFER) {
    recentWebhookAudit.pop();
  }

  return {
    configured: true as const,
    valid: true,
    auditEntry,
  };
}

export function getRecentWebhookAudit(): WebhookAuditRecord[] {
  return [...recentWebhookAudit];
}

export function getRouteDisbursementArchitecture() {
  const missingRouteVars = getMissingRazorpayVars(true);
  return {
    routeRequested: envConfig.razorpayRouteEnabled,
    routeEnabled: envConfig.razorpayRouteEnabled && missingRouteVars.length === 0,
    collectionGatewayConfigured: Boolean(envConfig.razorpayKeyId && envConfig.razorpayKeySecret),
    webhookConfigured: Boolean(envConfig.razorpayWebhookSecret),
    missingVars: envConfig.razorpayRouteEnabled ? missingRouteVars : getMissingRazorpayVars(false),
    model: 'Razorpay Route Linked Accounts (Direct Worker Wage Transfer)',
    distinctionNote:
      'Standard Razorpay Checkout collects funds from the contractor into the merchant settlement account. Automated direct payout to workers requires Razorpay Route activation and worker linked-account KYC onboarding.',
    requiredEnvVars: [
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
      'RAZORPAY_ROUTE_ENABLED',
    ],
  };
}
