import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_PERSONAS,
  DEMO_PERSONA_LIST,
  defaultPersonaForAccount,
  roleForPersona,
} from '../../src/data/demoPersonas.js';
import {
  validateAssignmentConsistency,
  validateBoundedText,
  validateDailyWageInr,
  validateFeedbackSubmission,
  validateIndianPhoneE164,
  validateMaskedLast4,
  validateProjectBudgetInr,
  validateShiftDateKey,
  validateSiteCode,
} from '../../src/utils/smartFormValidation.js';
import {
  computeFeedbackAnalytics,
  deriveFeedbackMascotMood,
} from '../../src/utils/feedbackAnalytics.js';
import { deriveAgnesSystemState } from '../../src/components/agnes/AgnesContextController.js';
import {
  classifyWorkerCategory,
  computeShiftWageInr,
  computeWageReconciliation,
  scopeWorkerRecordsByPersona,
} from '../../src/utils/wageLedger.js';
import {
  SIMULATED_FACE_OUTCOME_META,
  analyzeOperationalAnomalies,
  buildInitialSimulatedFaceEvents,
  createSimulatedFaceEvent,
  type SimulatedFaceOutcome,
} from '../../src/utils/attendanceIntelligence.js';
import type {
  AttendanceRecord,
  DisputeRecord,
  PaymentRecord,
  SiteAssignment,
  WorkRecord,
} from '../../src/types/index.js';

describe('Four-Persona Demonstration System', () => {
  it('defines all four distinct personas with appropriate roles and worker modes', () => {
    assert.equal(DEMO_PERSONA_LIST.length, 4);
    assert.deepEqual(
      DEMO_PERSONA_LIST.map((p) => p.id),
      ['builder', 'contractor', 'skilled_worker', 'dihadi_worker'],
    );
    assert.equal(roleForPersona('builder'), 'builder');
    assert.equal(roleForPersona('contractor'), 'contractor');
    assert.equal(roleForPersona('skilled_worker'), 'worker');
    assert.equal(roleForPersona('dihadi_worker'), 'worker');
    assert.equal(DEMO_PERSONAS.skilled_worker.profileMode, 'skilled');
    assert.equal(DEMO_PERSONAS.dihadi_worker.profileMode, 'profileless_dihadi');
    assert.equal(DEMO_PERSONAS.skilled_worker.dailyWageInr, 950);
    assert.equal(DEMO_PERSONAS.dihadi_worker.dailyWageInr, 650);
    assert.equal(DEMO_PERSONAS.skilled_worker.experienceYears, 7);
    assert.ok((DEMO_PERSONAS.skilled_worker.skills?.length ?? 0) >= 3);
  });

  it('maps user account metadata to the correct default persona', () => {
    assert.equal(defaultPersonaForAccount('builder', 'Apex Infra', 'PM'), 'builder');
    assert.equal(defaultPersonaForAccount('contractor', 'Deshmukh Civil', 'RCC'), 'contractor');
    assert.equal(
      defaultPersonaForAccount('worker', 'Independent Skilled Worker', 'Structural Steel'),
      'skilled_worker',
    );
    assert.equal(
      defaultPersonaForAccount('worker', 'Daily-Wage Dihadi (Zero-Profile)', 'Helper'),
      'dihadi_worker',
    );
    assert.equal(
      defaultPersonaForAccount('worker', 'Local Crew', 'Daily-Wage Dihadi Helper'),
      'dihadi_worker',
    );
  });
});

describe('Smart Form Validation & Agnes Mascot Reactions', () => {
  it('validates Indian E.164 phone numbers accurately', () => {
    assert.equal(validateIndianPhoneE164('+91').agnesState, 'listening');
    assert.equal(validateIndianPhoneE164('9876543210').agnesState, 'warning');
    assert.equal(validateIndianPhoneE164('+9198765').agnesState, 'warning');
    assert.equal(validateIndianPhoneE164('+91abc').agnesState, 'error');
    const ok = validateIndianPhoneE164('+919876543210');
    assert.equal(ok.valid, true);
    assert.equal(ok.agnesState, 'success');
  });

  it('validates daily wages including bounds and metro fairness floor warning', () => {
    assert.equal(validateDailyWageInr('50').valid, false);
    assert.equal(validateDailyWageInr('50').agnesState, 'error');
    assert.equal(validateDailyWageInr('90000').valid, false);
    assert.equal(validateDailyWageInr('90000').agnesState, 'error');

    const floorWarn = validateDailyWageInr('420');
    assert.equal(floorWarn.valid, true);
    assert.equal(floorWarn.severity, 'warning');
    assert.equal(floorWarn.agnesState, 'warning');

    const ok = validateDailyWageInr('950');
    assert.equal(ok.valid, true);
    assert.equal(ok.agnesState, 'success');
  });

  it('guards masked last-4 ID digits against full Aadhaar entry', () => {
    const fullAadhaar = validateMaskedLast4('123456789012');
    assert.equal(fullAadhaar.valid, false);
    assert.equal(fullAadhaar.agnesState, 'error');

    const partial = validateMaskedLast4('42');
    assert.equal(partial.valid, false);
    assert.equal(partial.agnesState, 'listening');

    const valid = validateMaskedLast4('4821');
    assert.equal(valid.valid, true);
    assert.equal(valid.agnesState, 'success');
  });

  it('validates site codes, project budgets, and bounded text fields', () => {
    assert.equal(validateSiteCode('A').valid, false);
    assert.equal(validateSiteCode('SITE 01').agnesState, 'warning');
    assert.equal(validateSiteCode('CR-HTB-26').valid, true);

    assert.equal(validateProjectBudgetInr('-100').valid, false);
    assert.equal(validateProjectBudgetInr('50000').agnesState, 'warning');
    assert.equal(validateProjectBudgetInr('85000000').valid, true);

    assert.equal(validateBoundedText('Hi', 'Project Name', 3, 120).agnesState, 'warning');
    assert.equal(validateBoundedText('Valid Site Name', 'Project Name', 3, 120).valid, true);
  });

  it('validates shift dates, future date rejection, and Overtime 1.5x alerts', () => {
    assert.equal(validateShiftDateKey('2026-99-99', 'Full Day', '2026-12-10').valid, false);
    assert.equal(validateShiftDateKey('2026-12-12', 'Full Day', '2026-12-10').valid, false);
    const overtime = validateShiftDateKey('2026-12-10', 'Overtime', '2026-12-10');
    assert.equal(overtime.valid, true);
    assert.equal(overtime.agnesState, 'warning');

    const normal = validateShiftDateKey('2026-12-10', 'Full Day', '2026-12-10');
    assert.equal(normal.valid, true);
    assert.equal(normal.agnesState, 'success');
  });

  it('detects duplicate active site-worker assignments', () => {
    const missing = validateAssignmentConsistency({
      projectId: 'p1',
      workerId: '',
      existingAssignments: [],
    });
    assert.equal(missing.valid, false);
    assert.equal(missing.agnesState, 'listening');

    const duplicate = validateAssignmentConsistency({
      projectId: 'p1',
      workerId: 'w1',
      existingAssignments: [{ projectId: 'p1', workerId: 'w1', status: 'Active' }],
    });
    assert.equal(duplicate.valid, false);
    assert.equal(duplicate.agnesState, 'warning');

    const allowedCompleted = validateAssignmentConsistency({
      projectId: 'p1',
      workerId: 'w1',
      existingAssignments: [{ projectId: 'p1', workerId: 'w1', status: 'Completed' }],
    });
    assert.equal(allowedCompleted.valid, true);
    assert.equal(allowedCompleted.agnesState, 'success');
  });

  it('validates feedback submissions and flags low ratings with Agnes warning', () => {
    assert.equal(validateFeedbackSubmission(0, 'Great site').valid, false);
    assert.equal(validateFeedbackSubmission(5, 'ok').valid, false);
    const low = validateFeedbackSubmission(2, 'Wages took two extra days to lock.');
    assert.equal(low.valid, true);
    assert.equal(low.agnesState, 'warning');

    const high = validateFeedbackSubmission(5, 'OTP check-in and wage lock worked smoothly.');
    assert.equal(high.valid, true);
    assert.equal(high.agnesState, 'success');
  });
});

describe('Feedback Intelligence & Rating-Driven Agnes Mascot Mood', () => {
  it('computes accurate averages, positive rate, distribution, and category breakdown', () => {
    const empty = computeFeedbackAnalytics([]);
    assert.equal(empty.totalCount, 0);
    assert.equal(empty.averageRating, 0);
    assert.equal(empty.mood.state, 'idle');

    const summary = computeFeedbackAnalytics([
      { rating: 5, category: 'Wage Fairness' },
      { rating: 4, category: 'OTP & Check-In' },
      { rating: 5, category: 'Wage Fairness' },
      { rating: 2, category: 'Site Safety' },
    ]);

    assert.equal(summary.totalCount, 4);
    assert.equal(summary.averageRating, 4);
    assert.equal(summary.positiveRatePercent, 75);
    assert.equal(summary.lowRatingCount, 1);
    assert.equal(summary.mood.state, 'success');

    const neutral = computeFeedbackAnalytics([
      { rating: 4, category: 'Wage Fairness' },
      { rating: 3, category: 'OTP & Check-In' },
    ]);
    assert.equal(neutral.averageRating, 3.5);
    assert.equal(neutral.mood.state, 'greeting');

    const fiveStar = summary.distribution.find((d) => d.stars === 5);
    assert.equal(fiveStar?.count, 2);
    assert.equal(fiveStar?.percent, 50);

    const wageCat = summary.categoryBreakdown.find((c) => c.category === 'Wage Fairness');
    assert.equal(wageCat?.count, 2);
    assert.equal(wageCat?.average, 5);
  });

  it('maps rating thresholds to all five Agnes mood states (>=4 Happy, 3-3.99 Neutral, <3 Sad)', () => {
    assert.equal(deriveFeedbackMascotMood(0, 0, 0).state, 'idle');
    assert.equal(deriveFeedbackMascotMood(3, 1.7, 3).state, 'error');
    assert.equal(deriveFeedbackMascotMood(3, 2.5, 2).state, 'warning');
    assert.equal(deriveFeedbackMascotMood(3, 3.8, 0).state, 'greeting');
    assert.equal(deriveFeedbackMascotMood(3, 4.0, 0).state, 'success');
    assert.equal(deriveFeedbackMascotMood(3, 4.6, 0).state, 'success');
  });

  it('integrates feedback rating signals into deriveAgnesSystemState with operational precedence', () => {
    assert.equal(
      deriveAgnesSystemState({ role: 'builder', averageFeedbackRating: 4.0, lowFeedbackCount: 0 }),
      'success',
    );
    assert.equal(
      deriveAgnesSystemState({ role: 'builder', averageFeedbackRating: 4.8, lowFeedbackCount: 0 }),
      'success',
    );
    assert.equal(
      deriveAgnesSystemState({ role: 'worker', averageFeedbackRating: 1.5, lowFeedbackCount: 2 }),
      'error',
    );
    assert.equal(
      deriveAgnesSystemState({ role: 'contractor', averageFeedbackRating: 2.6, lowFeedbackCount: 1 }),
      'warning',
    );
    // Operational alerts still take precedence over positive ratings
    assert.equal(
      deriveAgnesSystemState({
        role: 'builder',
        openDisputesCount: 1,
        averageFeedbackRating: 4.9,
        lowFeedbackCount: 0,
      }),
      'warning',
    );
  });
});

describe('Wage Ledger & Persona Scoping', () => {
  const assignments: SiteAssignment[] = [
    {
      id: 'asg-skilled',
      projectId: 'p1',
      projectName: 'Horizon Tower',
      builderId: 'b1',
      contractorId: 'c1',
      contractorName: 'Deshmukh Civil',
      workerId: 'u-1',
      workerName: 'Imran Khan',
      trade: 'Bar Bender & Structural Steel',
      dailyWageInr: 950,
      workerAcknowledged: true,
      status: 'Active',
      createdAt: null,
    },
    {
      id: 'asg-dihadi',
      projectId: 'p2',
      projectName: 'Metro Depot',
      builderId: 'b1',
      contractorId: 'c1',
      contractorName: 'Deshmukh Civil',
      workerId: 'u-1',
      workerName: 'Raju Yadav',
      trade: 'Daily-Wage Dihadi Helper (Zero-Profile)',
      dailyWageInr: 650,
      workerAcknowledged: true,
      status: 'Active',
      createdAt: null,
    },
  ];

  const shifts: AttendanceRecord[] = [
    {
      id: 'att-1',
      projectId: 'p1',
      projectName: 'Horizon Tower',
      assignmentId: 'asg-skilled',
      builderId: 'b1',
      contractorId: 'c1',
      workerId: 'u-1',
      workerName: 'Imran Khan',
      dateKey: '2026-12-09',
      shiftType: 'Full Day',
      wageEarnedInr: 950,
      status: 'Verified',
      workerAcknowledged: true,
      otpVerified: true,
      evidenceSource: 'Contractor',
      locked: true,
      recordedByUid: 'c1',
      createdAt: null,
    },
    {
      id: 'att-2',
      projectId: 'p2',
      projectName: 'Metro Depot',
      assignmentId: 'asg-dihadi',
      builderId: 'b1',
      contractorId: 'c1',
      workerId: 'u-1',
      workerName: 'Raju Yadav',
      dateKey: '2026-12-10',
      shiftType: 'Overtime',
      wageEarnedInr: 975,
      status: 'Marked',
      workerAcknowledged: false,
      otpVerified: false,
      evidenceSource: 'Worker',
      locked: false,
      recordedByUid: 'u-1',
      createdAt: null,
    },
  ];

  it('computes shift multipliers and classifies skilled vs profile-less dihadi workers', () => {
    assert.equal(computeShiftWageInr(950, 'Full Day'), 950);
    assert.equal(computeShiftWageInr(950, 'Half Day'), 475);
    assert.equal(computeShiftWageInr(650, 'Overtime'), 975);
    assert.equal(classifyWorkerCategory('Bar Bender', 'skilled'), 'skilled');
    assert.equal(classifyWorkerCategory('Helper', 'profileless_dihadi'), 'profileless_dihadi');
    assert.equal(classifyWorkerCategory('Dihadi Helper'), 'profileless_dihadi');
  });

  it('computes accurate wage reconciliation across locked, pending, paid, and worker categories', () => {
    const payments: PaymentRecord[] = [
      {
        id: 'pay-1',
        internalPaymentId: 'PAY-001',
        projectId: 'p1',
        projectName: 'Horizon Tower',
        builderId: 'b1',
        contractorId: 'c1',
        contractorName: 'Deshmukh Civil',
        workerId: 'u-1',
        workerName: 'Imran Khan',
        amountInr: 950,
        currency: 'INR',
        status: 'Successful',
        routeMode: 'demo_simulated_settlement',
        createdAt: null,
      },
    ];

    const recon = computeWageReconciliation(shifts, payments, assignments);
    assert.equal(recon.totalLoggedInr, 1925);
    assert.equal(recon.lockedWagesInr, 950);
    assert.equal(recon.unlockedPendingInr, 975);
    assert.equal(recon.paidOutInr, 950);
    assert.equal(recon.netUnpaidBalanceInr, 975);
    assert.equal(recon.skilledShiftsCount, 1);
    assert.equal(recon.dihadiShiftsCount, 1);
    assert.equal(recon.skilledWagesInr, 950);
    assert.equal(recon.dihadiWagesInr, 975);
  });

  it('scopes shared-UID worker records cleanly between skilled_worker and dihadi_worker personas', () => {
    const scopedSkilled = scopeWorkerRecordsByPersona({
      persona: 'skilled_worker',
      assignments,
      attendance: shifts,
      workRecords: [],
      payments: [],
      disputes: [],
    });
    const scopedDihadi = scopeWorkerRecordsByPersona({
      persona: 'dihadi_worker',
      assignments,
      attendance: shifts,
      workRecords: [],
      payments: [],
      disputes: [],
    });
    assert.equal(scopedSkilled.isMultiPersonaWorkspace, true);
    assert.equal(scopedSkilled.attendance.length, 1);
    assert.equal(scopedSkilled.attendance[0].workerName, 'Imran Khan');
    assert.equal(scopedDihadi.attendance.length, 1);
    assert.equal(scopedDihadi.attendance[0].workerName, 'Raju Yadav');
  });
});

describe('Attendance Anomaly Intelligence & Synthetic Face Verification', () => {
  it('flags duplicate shifts, wage discrepancies, flagged attendance, payment risks, and disputes', () => {
    const assignments: SiteAssignment[] = [
      {
        id: 'asg-1',
        projectId: 'p1',
        projectName: 'Horizon Tower',
        builderId: 'b1',
        contractorId: 'c1',
        contractorName: 'Deshmukh Civil',
        workerId: 'u1',
        workerName: 'Imran Khan',
        trade: 'Bar Bender',
        dailyWageInr: 950,
        workerAcknowledged: true,
        status: 'Active',
        createdAt: null,
      },
    ];
    const attendance: AttendanceRecord[] = [
      {
        id: 'a1',
        projectId: 'p1',
        projectName: 'Horizon Tower',
        assignmentId: 'asg-1',
        builderId: 'b1',
        contractorId: 'c1',
        workerId: 'u1',
        workerName: 'Imran Khan',
        dateKey: '2026-12-10',
        shiftType: 'Full Day',
        wageEarnedInr: 950,
        status: 'Marked',
        workerAcknowledged: false,
        otpVerified: false,
        evidenceSource: 'Contractor',
        locked: false,
        recordedByUid: 'c1',
        createdAt: null,
      },
      {
        id: 'a2',
        projectId: 'p1',
        projectName: 'Horizon Tower',
        assignmentId: 'asg-1',
        builderId: 'b1',
        contractorId: 'c1',
        workerId: 'u1',
        workerName: 'Imran Khan',
        dateKey: '2026-12-10',
        shiftType: 'Full Day',
        wageEarnedInr: 600,
        status: 'Flagged',
        workerAcknowledged: false,
        otpVerified: false,
        evidenceSource: 'Contractor',
        locked: false,
        recordedByUid: 'c1',
        createdAt: null,
      },
    ];
    const payments: PaymentRecord[] = [
      {
        id: 'pay-failed',
        internalPaymentId: 'PAY-FAIL-01',
        projectId: 'p1',
        projectName: 'Horizon Tower',
        builderId: 'b1',
        contractorId: 'c1',
        contractorName: 'Deshmukh Civil',
        workerId: 'u1',
        workerName: 'Imran Khan',
        amountInr: 950,
        currency: 'INR',
        status: 'Failed',
        routeMode: 'demo_simulated_settlement',
        createdAt: null,
      },
    ];
    const disputes: DisputeRecord[] = [
      {
        id: 'd1',
        projectId: 'p1',
        projectName: 'Horizon Tower',
        builderId: 'b1',
        contractorId: 'c1',
        workerId: 'u1',
        raisedByUid: 'u1',
        raisedByName: 'Imran Khan',
        category: 'Unpaid Wages',
        title: 'Overtime shift shortfall',
        description: 'Shortfall on overtime shift',
        disputedAmountInr: 475,
        status: 'Open',
        requiresHumanReview: true,
        createdAt: null,
      },
    ];
    const workRecords: WorkRecord[] = [
      {
        id: 'wr1',
        projectId: 'p1',
        projectName: 'Horizon Tower',
        assignmentId: 'asg-1',
        builderId: 'b1',
        contractorId: 'c1',
        workerId: 'u1',
        workerName: 'Imran Khan',
        dateKey: '2026-12-10',
        taskTitle: 'Beam rebar inspection',
        workSummary: 'Completed slab rebar tie-off',
        agreedWageInr: 950,
        builderReviewStatus: 'Flagged',
        workerAcknowledged: true,
        otpVerified: false,
        createdAt: null,
      },
    ];

    const anomalies = analyzeOperationalAnomalies({
      assignments,
      attendance,
      payments,
      disputes,
      workRecords,
    });
    const categories = new Set(anomalies.map((a) => a.category));
    assert.ok(categories.has('Duplicate Attendance'));
    assert.ok(categories.has('Wage Discrepancy'));
    assert.ok(categories.has('Unverified Shift'));
    assert.ok(categories.has('Payment Risk'));
    assert.ok(categories.has('Dispute Escalation'));
    assert.ok(categories.has('Missing Evidence'));
    assert.equal(anomalies[0].severity, 'high');
  });

  it('generates strictly synthetic face-verification notifications across all 6 required outcomes', () => {
    const outcomes = Object.keys(SIMULATED_FACE_OUTCOME_META) as SimulatedFaceOutcome[];
    assert.equal(outcomes.length, 6);

    for (const outcome of outcomes) {
      const ev = createSimulatedFaceEvent({
        workerName: 'Imran Khan (Demo Worker)',
        workerCategoryLabel: 'Skilled Worker (Demo)',
        siteName: 'CodeRED Horizon Tower — Block B',
        shiftLabel: 'Morning Shift',
        outcome,
      });
      assert.equal(ev.isSimulated, true);
      assert.equal(ev.read, false);
      assert.equal(ev.outcome, outcome);
      assert.ok(ev.statusLabel.length > 0);
      assert.ok(ev.attendanceNote.length > 0);
    }

    const seeded = buildInitialSimulatedFaceEvents([]);
    assert.ok(seeded.length >= 2);
    assert.ok(seeded.every((e) => e.isSimulated === true));
  });
});

