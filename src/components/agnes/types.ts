import type { AccountRole } from '../../types';

export type AgnesState =
  | 'idle'
  | 'greeting'
  | 'thinking'
  | 'success'
  | 'warning'
  | 'error'
  | 'listening';

export type AgnesSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export type AgnesTheme = 'light' | 'dark';

export interface AgnesStateMeta {
  state: AgnesState;
  label: string;
  shortNote: string;
  accentHex: string;
  visorGlowHex: string;
  shieldHex: string;
}

export interface AgnesSystemSignals {
  role: AccountRole;
  isBusy?: boolean;
  feedbackType?: 'ok' | 'err' | null;
  openDisputesCount?: number;
  anomalousPaymentsCount?: number;
  flaggedAttendanceCount?: number;
  unverifiedShiftsCount?: number;
  pendingWorkApprovalsCount?: number;
  pendingWagesInr?: number;
  averageFeedbackRating?: number | null;
  lowFeedbackCount?: number;
}

export interface AgnesChatMessage {
  id?: string;
  sender: 'user' | 'agnes';
  text: string;
  createdAt?: string | null;
  model?: string;
  toolsUsed?: string[];
  streaming?: boolean;
  isError?: boolean;
}
