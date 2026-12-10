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

  if (
    typeof signals.averageFeedbackRating === 'number' &&
    signals.averageFeedbackRating > 0
  ) {
    if (signals.averageFeedbackRating < 2.0) return 'error';
    if (signals.averageFeedbackRating < 3.0 || (signals.lowFeedbackCount || 0) > 0) {
      return 'warning';
    }
    if (signals.averageFeedbackRating >= 4.0) return 'success';
  }

  return 'idle';
}

export function getRoleGreeting(role: AccountRole, userName: string): string {
  const firstName = userName.trim().split(/\s+/)[0] || userName;
  if (role === 'worker') {
    return `Namaste ${firstName}. I'm Agnes, your Bhritak Bandhu worksite guide. Ask me anything about your wages, attendance shifts, site assignments, or how to document a dispute — and feel free to ask follow-up questions anytime.`;
  }
  if (role === 'contractor') {
    return `Hello ${firstName}. I'm Agnes, your worksite assistant and neutral mediator. I can review your attendance logs, flag wage calculation gaps, check worker verification status, and walk through settlement steps with you.`;
  }
  return `Hello ${firstName}. I'm Agnes, your Bhritak Bandhu worksite guide. I can review project workforce coverage, inspect attendance and wage consistency across sites, and highlight items that need your approval.`;
}

export function getRoleSuggestedActions(role: AccountRole): string[] {
  if (role === 'worker') {
    return [
      'Check my wages and pending payouts',
      'Summarize my attendance & OTP status',
      'Explain my current site assignment',
      'How do I raise a fair wage dispute?',
    ];
  }
  if (role === 'contractor') {
    return [
      'Check attendance & wage discrepancies',
      'Summarize pending wage calculations',
      'Review worker verification status',
      'What needs my attention today?',
    ];
  }
  return [
    'Summarize active projects & site risks',
    'Check attendance & wage consistency',
    'Review pending contractor submissions',
    'What approvals are waiting on me?',
  ];
}

