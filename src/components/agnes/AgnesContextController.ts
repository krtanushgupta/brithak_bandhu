import type { AccountRole } from '../../types';
import type { AgnesState, AgnesSystemSignals } from './types';

/**
 * Derives Agnes's truthful animation state strictly from verified backend states & real records.
 * Never claims success unless a backend operation has actually succeeded.
 */
export function deriveAgnesSystemState(signals: AgnesSystemSignals): AgnesState {
  if (signals.isBusy) return 'thinking';
  if (signals.feedbackType === 'err') return 'error';
  if (signals.feedbackType === 'ok') return 'success';

  const hasUrgentIssue =
    (signals.openDisputesCount || 0) > 0 ||
    (signals.anomalousPaymentsCount || 0) > 0 ||
    (signals.flaggedAttendanceCount || 0) > 0;

  if (hasUrgentIssue) return 'warning';

  const hasPendingAttention =
    (signals.unverifiedShiftsCount || 0) > 0 ||
    (signals.pendingWorkApprovalsCount || 0) > 0;

  if (hasPendingAttention && signals.role !== 'worker') {
    return 'warning';
  }

  return 'idle';
}

export function getRoleGreeting(role: AccountRole, userName: string): string {
  if (role === 'worker') {
    return `Namaste ${userName}. I am Agnes. Ask me to check your wages, explain today's attendance, review your assignment, or help raise a fair dispute.`;
  }
  if (role === 'contractor') {
    return `Hello ${userName}. I am Agnes, your Hybrid Moderator and Mediator. I can help inspect attendance discrepancies, pending wage calculations, OTP verification status, and Razorpay settlements.`;
  }
  return `Hello ${userName}. I am Agnes, Bhritak Bandhu's Hybrid Moderator and Mediator. Ask me to review project workforce coverage, audit contractor submissions, or check payment authorizations.`;
}

export function getRoleSuggestedActions(role: AccountRole): string[] {
  if (role === 'worker') {
    return [
      'Check my wages',
      'Show my attendance',
      'Explain my assignment',
      'Help me raise a dispute',
    ];
  }
  if (role === 'contractor') {
    return [
      'Check attendance discrepancies',
      'Review pending wage calculations',
      'View worker verification status',
      'Explain Razorpay settlement checks',
    ];
  }
  return [
    'Review project workforce',
    'Check contractor submissions',
    'Review payment authorization',
    'Summarize active site risks',
  ];
}
