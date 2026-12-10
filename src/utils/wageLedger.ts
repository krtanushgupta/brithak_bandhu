import type {
  AttendanceRecord,
  DemoPersonaId,
  DisputeRecord,
  PaymentRecord,
  SiteAssignment,
  WorkerCategory,
  WorkRecord,
} from '../types';

export type ShiftType = 'Full Day' | 'Half Day' | 'Overtime';

export const SHIFT_MULTIPLIERS: Record<ShiftType, number> = {
  'Full Day': 1,
  'Half Day': 0.5,
  Overtime: 1.5,
};

export function computeShiftWageInr(dailyWageInr: number, shiftType: ShiftType): number {
  const safeBase = Number.isFinite(dailyWageInr) && dailyWageInr > 0 ? dailyWageInr : 0;
  return Math.round(safeBase * (SHIFT_MULTIPLIERS[shiftType] ?? 1));
}

export function classifyWorkerCategory(
  trade?: string | null,
  explicitCategory?: WorkerCategory | null,
): WorkerCategory {
  if (explicitCategory === 'skilled' || explicitCategory === 'profileless_dihadi') {
    return explicitCategory;
  }
  const normalized = (trade || '').toLowerCase();
  if (
    normalized.includes('dihadi') ||
    normalized.includes('zero-profile') ||
    normalized.includes('profile-less')
  ) {
    return 'profileless_dihadi';
  }
  return 'skilled';
}

export interface WageReconciliationSummary {
  totalLoggedInr: number;
  lockedWagesInr: number;
  unlockedPendingInr: number;
  lockedShiftCount: number;
  unlockedShiftCount: number;
  flaggedShiftCount: number;
  otpVerifiedShiftCount: number;
  paidOutInr: number;
  pendingPayoutInr: number;
  netUnpaidBalanceInr: number;
  skilledWagesInr: number;
  dihadiWagesInr: number;
  skilledShiftsCount: number;
  dihadiShiftsCount: number;
}

export function computeWageReconciliation(
  attendance: Pick<
    AttendanceRecord,
    'assignmentId' | 'wageEarnedInr' | 'locked' | 'status' | 'otpVerified'
  >[],
  payments: Pick<PaymentRecord, 'amountInr' | 'status'>[],
  assignments: Pick<SiteAssignment, 'id' | 'trade'>[] = [],
): WageReconciliationSummary {
  const assignmentTradeMap = new Map<string, WorkerCategory>();
  for (const asgn of assignments) {
    assignmentTradeMap.set(asgn.id, classifyWorkerCategory(asgn.trade));
  }

  let totalLoggedInr = 0;
  let lockedWagesInr = 0;
  let unlockedPendingInr = 0;
  let lockedShiftCount = 0;
  let unlockedShiftCount = 0;
  let flaggedShiftCount = 0;
  let otpVerifiedShiftCount = 0;
  let skilledWagesInr = 0;
  let dihadiWagesInr = 0;
  let skilledShiftsCount = 0;
  let dihadiShiftsCount = 0;

  for (const rec of attendance) {
    const wage = Math.max(0, Math.round(rec.wageEarnedInr || 0));
    totalLoggedInr += wage;

    if (rec.otpVerified) otpVerifiedShiftCount += 1;
    if (rec.status === 'Flagged') flaggedShiftCount += 1;

    if (rec.locked || rec.status === 'Verified') {
      lockedWagesInr += wage;
      lockedShiftCount += 1;
    } else if (rec.status !== 'Flagged') {
      unlockedPendingInr += wage;
      unlockedShiftCount += 1;
    }

    const cat = assignmentTradeMap.get(rec.assignmentId) ?? 'skilled';
    if (cat === 'profileless_dihadi') {
      dihadiWagesInr += wage;
      dihadiShiftsCount += 1;
    } else {
      skilledWagesInr += wage;
      skilledShiftsCount += 1;
    }
  }

  let paidOutInr = 0;
  let pendingPayoutInr = 0;
  for (const pay of payments) {
    const amt = Math.max(0, Math.round(pay.amountInr || 0));
    if (pay.status === 'Successful') {
      paidOutInr += amt;
    } else if (pay.status === 'Pending' || pay.status === 'Processing' || pay.status === 'Created') {
      pendingPayoutInr += amt;
    }
  }

  const netUnpaidBalanceInr = Math.max(0, totalLoggedInr - paidOutInr);

  return {
    totalLoggedInr,
    lockedWagesInr,
    unlockedPendingInr,
    lockedShiftCount,
    unlockedShiftCount,
    flaggedShiftCount,
    otpVerifiedShiftCount,
    paidOutInr,
    pendingPayoutInr,
    netUnpaidBalanceInr,
    skilledWagesInr,
    dihadiWagesInr,
    skilledShiftsCount,
    dihadiShiftsCount,
  };
}

export interface ScopedWorkerDataset {
  isMultiPersonaWorkspace: boolean;
  assignments: SiteAssignment[];
  attendance: AttendanceRecord[];
  workRecords: WorkRecord[];
  payments: PaymentRecord[];
  disputes: DisputeRecord[];
}

/**
 * When a workspace contains both Skilled Worker and Profile-Less Dihadi assignments
 * (such as the interconnected 4-persona demo dataset), switching between `skilled_worker`
 * and `dihadi_worker` scopes the Worker Dashboard's assignments, attendance, work records,
 * payments, and disputes consistently to the active persona.
 *
 * For single-worker real accounts that only have one worker type, all records are preserved.
 */
export function scopeWorkerRecordsByPersona(params: {
  persona: DemoPersonaId;
  assignments: SiteAssignment[];
  attendance: AttendanceRecord[];
  workRecords: WorkRecord[];
  payments: PaymentRecord[];
  disputes: DisputeRecord[];
}): ScopedWorkerDataset {
  const { persona, assignments, attendance, workRecords, payments, disputes } = params;
  const skilledAsgns = assignments.filter(
    (a) => classifyWorkerCategory(a.trade) === 'skilled',
  );
  const dihadiAsgns = assignments.filter(
    (a) => classifyWorkerCategory(a.trade) === 'profileless_dihadi',
  );

  const isMultiPersonaWorkspace = skilledAsgns.length > 0 && dihadiAsgns.length > 0;
  if (!isMultiPersonaWorkspace || (persona !== 'skilled_worker' && persona !== 'dihadi_worker')) {
    return {
      isMultiPersonaWorkspace,
      assignments,
      attendance,
      workRecords,
      payments,
      disputes,
    };
  }

  const targetAssignments = persona === 'dihadi_worker' ? dihadiAsgns : skilledAsgns;
  const assignmentIds = new Set(targetAssignments.map((a) => a.id));
  const projectIds = new Set(targetAssignments.map((a) => a.projectId));
  const workerNames = new Set(targetAssignments.map((a) => a.workerName.toLowerCase()));

  const scopedAttendance = attendance.filter((a) => assignmentIds.has(a.assignmentId));
  const scopedWorkRecords = workRecords.filter((w) => assignmentIds.has(w.assignmentId));
  const scopedPayments = payments.filter(
    (p) =>
      workerNames.has((p.workerName || '').toLowerCase()) ||
      (p.workRecordId && scopedWorkRecords.some((w) => w.id === p.workRecordId)),
  );
  const scopedDisputes = disputes.filter(
    (d) =>
      workerNames.has((d.raisedByName || '').toLowerCase()) ||
      projectIds.has(d.projectId),
  );

  return {
    isMultiPersonaWorkspace,
    assignments: targetAssignments,
    attendance: scopedAttendance,
    workRecords: scopedWorkRecords,
    payments: scopedPayments,
    disputes: scopedDisputes,
  };
}
