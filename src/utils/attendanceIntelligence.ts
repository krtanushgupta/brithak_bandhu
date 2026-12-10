import type {
  AttendanceRecord,
  DisputeRecord,
  PaymentRecord,
  SiteAssignment,
  WorkRecord,
} from '../types';
import { computeShiftWageInr } from './wageLedger';

export type OperationalAnomalySeverity = 'high' | 'medium' | 'low';

export interface OperationalAnomaly {
  id: string;
  severity: OperationalAnomalySeverity;
  category:
    | 'Duplicate Attendance'
    | 'Wage Discrepancy'
    | 'Unverified Shift'
    | 'Payment Risk'
    | 'Dispute Escalation'
    | 'Missing Evidence';
  title: string;
  detail: string;
  requiresHumanReview: boolean;
  relatedRecordId?: string;
}

/**
 * Pure operational intelligence analyzer grounded strictly in authorized Firestore records.
 * Never fabricates facts, never auto-marks workers absent, and always flags consequential issues
 * for human review.
 */
export function analyzeOperationalAnomalies(params: {
  assignments: SiteAssignment[];
  attendance: AttendanceRecord[];
  workRecords: WorkRecord[];
  payments: PaymentRecord[];
  disputes: DisputeRecord[];
}): OperationalAnomaly[] {
  const anomalies: OperationalAnomaly[] = [];
  const assignmentById = new Map(params.assignments.map((a) => [a.id, a]));

  // 1. Detect duplicate attendance for same worker + project + dateKey
  const seenShiftKeys = new Map<string, AttendanceRecord>();
  for (const rec of params.attendance) {
    const key = `${rec.workerName.toLowerCase()}::${rec.projectId}::${rec.dateKey}`;
    const existing = seenShiftKeys.get(key);
    if (existing && existing.id !== rec.id) {
      anomalies.push({
        id: `dup_${rec.id}`,
        severity: 'high',
        category: 'Duplicate Attendance',
        title: `Duplicate shift detected for ${rec.workerName} (${rec.dateKey})`,
        detail: `Multiple attendance records exist on ${rec.projectName} for ${rec.dateKey}. Human review required before locking wages.`,
        requiresHumanReview: true,
        relatedRecordId: rec.id,
      });
    } else {
      seenShiftKeys.set(key, rec);
    }

    // 2. Detect wage calculation discrepancies against agreed assignment rate
    const asgn = assignmentById.get(rec.assignmentId);
    if (asgn) {
      const expected = computeShiftWageInr(asgn.dailyWageInr, rec.shiftType);
      if (Math.abs(expected - rec.wageEarnedInr) > 10) {
        anomalies.push({
          id: `wage_${rec.id}`,
          severity: 'high',
          category: 'Wage Discrepancy',
          title: `Wage mismatch on ${rec.workerName}'s ${rec.shiftType} shift`,
          detail: `Recorded ₹${rec.wageEarnedInr} vs expected ₹${expected} (${rec.shiftType} of ₹${asgn.dailyWageInr}/day). Review before settlement.`,
          requiresHumanReview: true,
          relatedRecordId: rec.id,
        });
      }
    }

    // 3. Flagged shifts or missing OTP / GPS evidence on unlocked shifts
    if (rec.status === 'Flagged') {
      anomalies.push({
        id: `flag_${rec.id}`,
        severity: 'high',
        category: 'Unverified Shift',
        title: `Flagged attendance requires human resolution (${rec.workerName})`,
        detail: `${rec.dateKey} · ${rec.projectName}. Technical or site discrepancy never auto-marks absent — review with worker & contractor.`,
        requiresHumanReview: true,
        relatedRecordId: rec.id,
      });
    } else if (!rec.locked && !rec.otpVerified) {
      anomalies.push({
        id: `unver_${rec.id}`,
        severity: 'medium',
        category: 'Missing Evidence',
        title: `Shift awaiting OTP & Builder wage-lock (${rec.workerName})`,
        detail: `${rec.dateKey} · ${rec.shiftType} (₹${rec.wageEarnedInr}) on ${rec.projectName} is still unlocked.`,
        requiresHumanReview: false,
        relatedRecordId: rec.id,
      });
    }
  }

  // 4. Payment failures or under-review settlements
  for (const pay of params.payments) {
    if (pay.status === 'Failed' || pay.status === 'Under Review') {
      anomalies.push({
        id: `pay_${pay.id}`,
        severity: 'high',
        category: 'Payment Risk',
        title: `Payment ${pay.status} for ${pay.workerName} (₹${pay.amountInr})`,
        detail: `Ref ${pay.internalPaymentId} on ${pay.projectName} requires reconciliation before closing payroll.`,
        requiresHumanReview: true,
        relatedRecordId: pay.id,
      });
    }
  }

  // 5. Unresolved disputes
  for (const disp of params.disputes) {
    if (disp.status !== 'Resolved') {
      anomalies.push({
        id: `disp_${disp.id}`,
        severity: disp.disputedAmountInr > 0 ? 'high' : 'medium',
        category: 'Dispute Escalation',
        title: `Open ${disp.category}: ${disp.title}`,
        detail: `Raised by ${disp.raisedByName} (₹${disp.disputedAmountInr}) — status "${disp.status}". Human decision required.`,
        requiresHumanReview: true,
        relatedRecordId: disp.id,
      });
    }
  }

  // 6. Conflicting or flagged work records
  for (const wr of params.workRecords) {
    if (wr.builderReviewStatus === 'Flagged') {
      anomalies.push({
        id: `wrk_${wr.id}`,
        severity: 'medium',
        category: 'Missing Evidence',
        title: `Flagged work log: ${wr.taskTitle}`,
        detail: wr.discrepancyNote || `Review contractor proof for ${wr.workerName} on ${wr.projectName}.`,
        requiresHumanReview: true,
        relatedRecordId: wr.id,
      });
    }
  }

  const order: Record<OperationalAnomalySeverity, number> = { high: 0, medium: 1, low: 2 };
  return anomalies.sort((a, b) => order[a.severity] - order[b.severity]);
}

// --- SIMULATED FACE VERIFICATION NOTIFICATION EXPERIENCE (ZERO BIOMETRICS, ZERO CAMERA) ---

export type SimulatedFaceOutcome =
  | 'demo_match_successful'
  | 'no_match_human_review'
  | 'verification_pending'
  | 'multiple_demo_records'
  | 'verification_failed'
  | 'manual_review_required';

export type ShiftWindowLabel = 'Morning Shift' | 'Evening Shift' | 'Night Shift' | 'Overtime Shift';

export interface SimulatedFaceVerificationEvent {
  id: string;
  isSimulated: true;
  outcome: SimulatedFaceOutcome;
  statusLabel: string;
  workerName: string;
  workerCategoryLabel: 'Skilled Worker (Demo)' | 'Profile-Less Dihadi Worker (Demo)';
  siteName: string;
  shiftLabel: ShiftWindowLabel;
  attendanceNote: string;
  timestampIso: string;
  requiresHumanReview: boolean;
  humanReviewed: boolean;
  read: boolean;
  relatedAttendanceId?: string;
}

export const SIMULATED_FACE_OUTCOME_META: Record<
  SimulatedFaceOutcome,
  {
    statusLabel: string;
    attendanceNote: string;
    requiresHumanReview: boolean;
    tone: 'success' | 'warning' | 'error' | 'neutral';
  }
> = {
  demo_match_successful: {
    statusLabel: 'Demo Match Successful',
    attendanceNote: 'Awaiting 6-digit OTP verification & Builder wage lock.',
    requiresHumanReview: false,
    tone: 'success',
  },
  no_match_human_review: {
    statusLabel: 'No Match — Human Verification Required',
    attendanceNote: 'Worker is NOT marked absent automatically. Escalated for supervisor confirmation.',
    requiresHumanReview: true,
    tone: 'warning',
  },
  verification_pending: {
    statusLabel: 'Verification Pending',
    attendanceNote: 'Check-in logged at site gate; awaiting shift OTP confirmation.',
    requiresHumanReview: false,
    tone: 'neutral',
  },
  multiple_demo_records: {
    statusLabel: 'Multiple Demo Records Detected',
    attendanceNote: 'Possible duplicate check-in event; human review required before locking wages.',
    requiresHumanReview: true,
    tone: 'warning',
  },
  verification_failed: {
    statusLabel: 'Attendance Verification Failed',
    attendanceNote: 'Technical check-in retry needed — human review preserves worker wage rights.',
    requiresHumanReview: true,
    tone: 'error',
  },
  manual_review_required: {
    statusLabel: 'Manual Review Required',
    attendanceNote: 'Shift timing variance flagged for Builder/Contractor sign-off.',
    requiresHumanReview: true,
    tone: 'warning',
  },
};

export function createSimulatedFaceEvent(params: {
  outcome: SimulatedFaceOutcome;
  workerName?: string;
  workerCategoryLabel?: SimulatedFaceVerificationEvent['workerCategoryLabel'];
  siteName?: string;
  shiftLabel?: ShiftWindowLabel;
  relatedAttendanceId?: string;
  offsetMinutesAgo?: number;
}): SimulatedFaceVerificationEvent {
  const meta = SIMULATED_FACE_OUTCOME_META[params.outcome];
  const ts = new Date(Date.now() - (params.offsetMinutesAgo || 0) * 60_000).toISOString();
  return {
    id: `sim_fv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    isSimulated: true,
    outcome: params.outcome,
    statusLabel: meta.statusLabel,
    workerName: params.workerName || 'Ramesh Kumar Yadav (Demo Worker)',
    workerCategoryLabel: params.workerCategoryLabel || 'Skilled Worker (Demo)',
    siteName: params.siteName || 'CodeRED Horizon Tower — Block B',
    shiftLabel: params.shiftLabel || 'Morning Shift',
    attendanceNote: meta.attendanceNote,
    timestampIso: ts,
    requiresHumanReview: meta.requiresHumanReview,
    humanReviewed: false,
    read: false,
    relatedAttendanceId: params.relatedAttendanceId,
  };
}

export function buildInitialSimulatedFaceEvents(
  attendance: AttendanceRecord[] = [],
): SimulatedFaceVerificationEvent[] {
  const firstSkilled = attendance.find((a) =>
    a.workerName.toLowerCase().includes('ramesh'),
  );
  const firstDihadi = attendance.find((a) =>
    a.workerName.toLowerCase().includes('sunil'),
  );

  return [
    createSimulatedFaceEvent({
      outcome: 'demo_match_successful',
      workerName: 'Ramesh Kumar Yadav (Demo Worker)',
      workerCategoryLabel: 'Skilled Worker (Demo)',
      siteName: firstSkilled?.projectName || 'CodeRED Horizon Tower — Block B',
      shiftLabel: 'Morning Shift',
      relatedAttendanceId: firstSkilled?.id,
      offsetMinutesAgo: 12,
    }),
    createSimulatedFaceEvent({
      outcome: 'verification_pending',
      workerName: 'Sunil Paswan (Demo Worker)',
      workerCategoryLabel: 'Profile-Less Dihadi Worker (Demo)',
      siteName: firstDihadi?.projectName || 'Metro Depot Phase II — Pier Yard',
      shiftLabel: 'Morning Shift',
      relatedAttendanceId: firstDihadi?.id,
      offsetMinutesAgo: 28,
    }),
    createSimulatedFaceEvent({
      outcome: 'no_match_human_review',
      workerName: 'Imran Ansari (Demo Worker)',
      workerCategoryLabel: 'Skilled Worker (Demo)',
      siteName: 'CodeRED Horizon Tower — Block B',
      shiftLabel: 'Overtime Shift',
      offsetMinutesAgo: 65,
    }),
  ];
}
