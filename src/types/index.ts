import type { Timestamp } from 'firebase/firestore';

export type AccountRole = 'builder' | 'contractor' | 'worker';

export type DemoPersonaId = 'builder' | 'contractor' | 'skilled_worker' | 'dihadi_worker';

export type FeedbackCategory =
  | 'Wage Fairness'
  | 'Site Safety'
  | 'OTP & Check-In'
  | 'Agnes AI Helpfulness'
  | 'Contractor Coordination';

export type VerificationStatus = 'Pending' | 'Under Review' | 'Verified' | 'Rejected';

export type PaymentStatus =
  | 'Created'
  | 'Pending'
  | 'Processing'
  | 'Successful'
  | 'Failed'
  | 'Refunded'
  | 'Under Review';

export interface UserAccount {
  id: string;
  uid: string;
  displayName: string;
  accountType: AccountRole;
  organization?: string;
  trade?: string;
  verificationStatus: VerificationStatus;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserPrivatePii {
  uid: string;
  email: string;
  phone?: string;
  phoneVerified?: boolean;
  phoneVerifiedAt?: string;
  phoneVerificationAttestation?: string;
  address?: string;
  razorpayLinkedAccountId?: string;
  updatedAt?: Timestamp | null;
}

export interface BuilderProfile {
  id: string;
  userId: string;
  displayName: string;
  companyName: string;
  city?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ContractorProfile {
  id: string;
  userId: string;
  createdByUid: string;
  builderId: string;
  displayName: string;
  firmName: string;
  specialization?: string;
  isOpenForAssignment: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type WorkerCategory = 'skilled' | 'profileless_dihadi';

export interface WorkerProfile {
  id: string;
  userId: string;
  createdByUid: string;
  contractorId: string;
  builderId: string;
  displayName: string;
  trade: string;
  workerCategory?: WorkerCategory;
  skills?: string[];
  experienceYears?: number;
  workProfileSummary?: string;
  dailyWageInr: number;
  verificationStatus: VerificationStatus;
  isOpenForAssignment: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ProjectRecord {
  id: string;
  builderId: string;
  builderName: string;
  name: string;
  siteLocation: string;
  siteCode: string;
  budgetInr: number;
  progressPercent: number;
  status: 'Active' | 'On Hold' | 'Completed';
  contractorIds: string[];
  workerIds: string[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SiteAssignment {
  id: string;
  projectId: string;
  projectName: string;
  builderId: string;
  contractorId: string;
  contractorName: string;
  workerId: string;
  workerName: string;
  trade: string;
  dailyWageInr: number;
  workerAcknowledged: boolean;
  status: 'Assigned' | 'Active' | 'Completed';
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AttendanceRecord {
  id: string;
  projectId: string;
  projectName: string;
  assignmentId: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  workerName: string;
  dateKey: string;
  shiftType: 'Full Day' | 'Half Day' | 'Overtime';
  wageEarnedInr: number;
  status: 'Marked' | 'OTP Confirmed' | 'Verified' | 'Flagged';
  workerAcknowledged: boolean;
  otpVerified: boolean;
  otpAttestationHash?: string;
  gpsCoords?: string;
  evidenceSource: 'Worker' | 'Contractor' | 'Builder' | 'Agnes' | 'Site Proof';
  locked: boolean;
  recordedByUid: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface WorkRecord {
  id: string;
  projectId: string;
  projectName: string;
  assignmentId: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  workerName: string;
  taskTitle: string;
  workSummary: string;
  dateKey: string;
  agreedWageInr: number;
  builderReviewStatus: 'Pending' | 'Approved' | 'Flagged';
  workerAcknowledged: boolean;
  otpVerified: boolean;
  discrepancyNote?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface WorkProof {
  id: string;
  projectId: string;
  workRecordId: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  submittedByUid: string;
  sourceType: 'Worker' | 'Contractor' | 'Builder' | 'Agnes' | 'CCTV/Site';
  caption: string;
  gpsCoords?: string;
  agnesVisionSummary?: string;
  reviewStatus: 'Pending' | 'Under Review' | 'Verified' | 'Flagged';
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PaymentRecord {
  id: string;
  internalPaymentId: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  workerId: string;
  workerName: string;
  contractorId: string;
  contractorName: string;
  builderId: string;
  projectId: string;
  projectName: string;
  workRecordId?: string;
  amountInr: number;
  currency: 'INR';
  status: PaymentStatus;
  transactionReference?: string;
  verificationHash?: string;
  routeMode?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PaymentEvent {
  id: string;
  paymentId: string;
  workerId: string;
  contractorId: string;
  builderId: string;
  actorUid: string;
  eventType: string;
  statusAfter: PaymentStatus;
  details: string;
  createdAt?: Timestamp | null;
}

export interface DisputeRecord {
  id: string;
  projectId: string;
  projectName: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  raisedByUid: string;
  raisedByName: string;
  category: 'Unpaid Wages' | 'Attendance Mismatch' | 'Work Proof Conflict' | 'Other';
  title: string;
  description: string;
  disputedAmountInr: number;
  status: 'Open' | 'Agnes Mediating' | 'Human Review Required' | 'Resolved';
  contractorResponse?: string;
  agnesSummary?: string;
  agnesRecommendation?: string;
  requiresHumanReview: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VerificationRecord {
  id: string;
  workerId: string;
  workerName: string;
  contractorId?: string;
  documentType: 'Aadhaar (eKYC Ref)' | 'Voter ID' | 'e-Shram Card' | 'PAN';
  maskedLast4: string;
  verificationMode: 'dev_mock_otp' | 'authorized_provider' | 'agnes_vision_assisted';
  status: VerificationStatus;
  agnesVisionNote?: string;
  reviewerNote?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface NotificationRecord {
  id: string;
  recipientId: string;
  senderId: string;
  title: string;
  body: string;
  category: 'Payment' | 'Attendance' | 'Dispute' | 'Verification' | 'Agnes';
  read: boolean;
  createdAt?: Timestamp | null;
}

export interface MessageRecord {
  id: string;
  projectId: string;
  senderId: string;
  senderName: string;
  senderRole: AccountRole;
  recipientId: string;
  recipientName: string;
  body: string;
  createdAt?: Timestamp | null;
}

export interface AgnesCaseRecord {
  id: string;
  projectId?: string;
  builderId?: string;
  contractorId?: string;
  workerId?: string;
  createdByUid: string;
  caseType: 'Moderation' | 'Mediation' | 'Vision';
  riskLevel: 'Low' | 'Medium' | 'High' | 'Critical';
  category: string;
  summary: string;
  recommendedAction: string;
  requiresHumanReview: boolean;
  status: 'Open' | 'Under Human Review' | 'Closed';
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AgnesAuditLogRecord {
  id: string;
  actorUid: string;
  builderId?: string;
  contractorId?: string;
  workerId?: string;
  actionType: string;
  summary: string;
  requiresHumanReview: boolean;
  createdAt?: Timestamp | null;
}

export interface AgnesConversationRecord {
  id: string;
  ownerUid: string;
  role: AccountRole;
  title: string;
  lastMessagePreview: string;
  messageCount: number;
  archived: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AgnesConversationMessageRecord {
  id: string;
  conversationId: string;
  ownerUid: string;
  sender: 'user' | 'agnes';
  text: string;
  model?: string;
  provider?: '' | 'agnes' | 'gemini' | 'freellmapi';
  toolsUsed?: string[];
  createdAt?: Timestamp | null;
}

export interface FeedbackEntryRecord {
  id: string;
  authorUid: string;
  authorName: string;
  authorRole: AccountRole;
  authorPersona: DemoPersonaId;
  projectId?: string;
  projectName?: string;
  category: FeedbackCategory;
  rating: number;
  comment: string;
  createdAt?: Timestamp | null;
}

export interface SystemConfigStatus {
  agnesConfigured: boolean;
  razorpayConfigured: boolean;
  razorpayKeyId: string | null;
  razorpayMode: 'test' | 'live' | 'unconfigured';
  webhookConfigured: boolean;
  razorpayRouteEnabled: boolean;
  smsProviderConfigured?: boolean;
  twilioVerifyConfigured?: boolean;
  demoPhoneAuthEnabled?: boolean;
  cashConfirmationDelayMinutes?: number;
  devMockVerificationEnabled: boolean;
  environment: string;
}

export type CashPaymentStatus =
  | 'AWAITING_WORKER_CONFIRMATION'
  | 'CONFIRMED'
  | 'DISPUTED'
  | 'NO_RESPONSE';

export type CashNotificationStatus = 'SCHEDULED' | 'SENDING' | 'SENT' | 'RETRY_PENDING' | 'FAILED';

export type CashDisputeStatus = 'OPEN' | 'UNDER_INVESTIGATION' | 'RESOLVED';

export interface WorkerCashOtpResponse {
  ok: true;
  otpId: string;
  workerId: string;
  workerName: string;
  code: string;
  status: 'ACTIVE';
  createdAt: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface ActiveWorkerCashOtpMeta {
  otpId: string;
  workerId: string;
  expiresAt: string;
  attemptsUsed: number;
  maxAttempts: number;
  createdAt: string;
}

export interface CashPaymentNotificationDto {
  id: string;
  notificationType: string;
  scheduledAt: string;
  sentAt: string | null;
  deliveryStatus: CashNotificationStatus;
  twilioMessageSid: string | null;
  retryCount: number;
  maxRetries: number;
  nextRetryAt: string | null;
  lastError: string | null;
}

export interface CashPaymentTransactionDto {
  id: string;
  transactionReference: string;
  builderId: string;
  builderName: string;
  workerId: string;
  workerName: string;
  maskedWorkerPhone: string;
  siteId: string;
  siteName: string;
  amountInr: number;
  paymentMethod: 'CASH';
  status: CashPaymentStatus;
  initiatedAt: string;
  scheduledConfirmationAt: string;
  responseDeadlineAt: string;
  workerConfirmedAt: string | null;
  workerResponse: 'RECEIVED' | 'NOT_RECEIVED' | null;
  disputeReason: string | null;
  disputeId: string | null;
  disputeStatus: CashDisputeStatus | null;
  createdAt: string;
  updatedAt: string;
  notification: CashPaymentNotificationDto | null;
}

export interface CashPaymentAuditLogDto {
  id: string;
  transactionId: string | null;
  workerId: string | null;
  builderId: string | null;
  actorUid: string;
  actorRole: string;
  eventType: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AgnesModerationResult {
  riskLevel: 'Low' | 'Medium' | 'High' | 'Critical';
  category: string;
  summary: string;
  contradictions: string[];
  recommendedAction: string;
  requiresHumanReview: boolean;
  auditedAt: string;
}

export interface AgnesMediationResult {
  neutralSummary: string;
  identifiedContradictions: string[];
  requestedEvidence: string[];
  recommendedResolution: string;
  escalateToHuman: boolean;
  mediatedAt: string;
}

export interface AgnesVisionResult {
  inspectionType: 'work_proof' | 'identity_document_assist';
  observations: string;
  discrepancyFlags: string[];
  qualityAssessment: string;
  recommendedStatus: 'Under Review' | 'Pending';
  requiresHumanReview: boolean;
  disclaimer: string;
  inspectedAt: string;
}
