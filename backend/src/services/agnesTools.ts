import { listAgnesOtpVerificationEventsForUser } from './otpService.ts';
import type { AiToolDeclaration } from './ai/types.ts';

export type AgnesRole = 'builder' | 'contractor' | 'worker';

export interface AgnesToolExecutionContext {
  uid: string;
  role: AgnesRole;
  userName: string;
  organization?: string;
  trade?: string;
  verificationStatus?: string;
  contextSummary: Record<string, unknown>;
}

/**
 * Strictly read-only, controlled tools that Agnes can call to retrieve verified
 * application data and structured operational workflows for the authenticated caller.
 *
 * Security invariants:
 * - No tool mutates state or triggers external side effects.
 * - Every tool is scoped exclusively to ctx.uid and ctx.role.
 * - All model-provided arguments are validated before use.
 */
export const AGNES_READ_ONLY_TOOLS: AiToolDeclaration[] = [
  {
    name: 'get_workspace_summary',
    description:
      'Inspect the authenticated user’s authorized Bhritak Bandhu workspace metrics (projects, assignments, attendance, work records, wages, payments, and disputes). Use this when answering questions about counts, balances, or current workspace status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        focusArea: {
          type: 'STRING',
          description:
            'Optional focus area: all, attendance, wages, payments, disputes, or projects.',
          enum: ['all', 'attendance', 'wages', 'payments', 'disputes', 'projects'],
        },
      },
    },
  },
  {
    name: 'get_otp_verification_ledger',
    description:
      'Retrieve recent site attendance SMS OTP verification events strictly for the authenticated user. Useful for confirming whether recent attendance shifts were OTP-verified and locked.',
    parameters: {
      type: 'OBJECT',
      properties: {
        limit: {
          type: 'INTEGER',
          description: 'Maximum number of recent OTP verification events to return (1 to 10).',
        },
      },
    },
  },
  {
    name: 'analyze_wage_and_attendance_consistency',
    description:
      'Run deterministic consistency checks across the user’s authorized attendance, work, and payment summary numbers to highlight potential gaps or follow-ups without fabricating records.',
    parameters: {
      type: 'OBJECT',
      properties: {
        includeRecommendations: {
          type: 'BOOLEAN',
          description: 'Whether to include concrete next-step recommendations.',
        },
      },
    },
  },
  {
    name: 'get_workflow_guide',
    description:
      'Return step-by-step Bhritak Bandhu operational guidance tailored to the authenticated user’s role.',
    parameters: {
      type: 'OBJECT',
      properties: {
        workflow: {
          type: 'STRING',
          description: 'The Bhritak Bandhu workflow to explain.',
          enum: [
            'attendance_otp',
            'wage_reconciliation',
            'dispute_filing',
            'payment_settlement',
            'identity_verification',
            'worker_onboarding',
          ],
        },
      },
      required: ['workflow'],
    },
  },
];

function readNumericField(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return null;
}

function readArrayLength(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (Array.isArray(val)) return val.length;
  }
  return null;
}

function buildWorkflowSteps(role: AgnesRole, workflow: string): {
  title: string;
  role: AgnesRole;
  steps: string[];
  guardrailNote: string;
} {
  const guardrailNote =
    'Agnes guides and explains workflows, but human confirmation (Builder, Contractor, or Worker as required by policy) is always required for wage approvals, payment releases, and dispute closures.';

  switch (workflow) {
    case 'attendance_otp':
      if (role === 'worker') {
        return {
          title: 'Confirming Your Daily Attendance with SMS OTP',
          role,
          steps: [
            'Open your Worker Dashboard → Attendance tab and locate today’s marked shift.',
            'Tap Request Attendance OTP so Bhritak Bandhu sends a 6-digit code to your verified mobile number.',
            'Enter the 6-digit code before it expires to confirm and lock your shift and daily wage.',
            'Once locked, your shift type and earned wage cannot be altered unilaterally.',
          ],
          guardrailNote,
        };
      }
      return {
        title: 'Recording & Locking Site Attendance via OTP',
        role,
        steps: [
          'Record the worker’s shift (Full Day, Half Day, or Overtime) under the assigned site.',
          'Have the worker confirm via the 6-digit SMS OTP sent to their registered phone.',
          'Verify the shift status transitions to OTP Confirmed / Verified with the lock enabled.',
          'Flag any discrepancy immediately so it is documented before payroll submission.',
        ],
        guardrailNote,
      };

    case 'wage_reconciliation':
      return {
        title: 'Reconciling Verified Attendance & Wages',
        role,
        steps: [
          'Compare locked, OTP-verified attendance records against submitted work records.',
          'Verify that agreed daily wage rates match the active Site Assignment.',
          'Check Razorpay payment records for status "Successful" and a verified payment reference before treating a wage as settled.',
          'If amounts disagree, open or update a Dispute record with supporting site proof rather than editing locked logs.',
        ],
        guardrailNote,
      };

    case 'dispute_filing':
      return {
        title: 'Raising & Resolving a Fair Worksite Dispute',
        role,
        steps: [
          'Open the Disputes section in your dashboard and choose the exact category (Wage, Attendance, Work Quality, or Safety).',
          'State the specific dates, shift records, and disputed INR amount clearly.',
          'Attach or reference OTP-verified attendance entries, work proofs, or payment receipts.',
          'Trigger Agnes Mediation for an impartial contradiction summary; final resolution requires human review and confirmation.',
        ],
        guardrailNote,
      };

    case 'payment_settlement':
      return {
        title: 'Wage Payment Authorization & Settlement Verification',
        role,
        steps: [
          'Ensure underlying work and attendance records are verified and approved.',
          'Initiate checkout through the Razorpay order flow from the Contractor/Builder payments tab.',
          'Wait for server-side signature/webhook reconciliation — only status "Successful" with a verified reference confirms settlement.',
          'Never re-initiate a failed or pending payment without checking existing gateway order references first.',
        ],
        guardrailNote,
      };

    case 'identity_verification':
      return {
        title: 'Identity & Phone Verification',
        role,
        steps: [
          'Verify your mobile number through the Twilio Verify SMS OTP prompt.',
          'Submit only masked last-4 document references (Bhritak Bandhu never stores raw Aadhaar numbers or raw OTPs).',
          'Optionally use Agnes Vision for photo legibility assistance — final identity approval is always performed by an authorized human/provider review.',
        ],
        guardrailNote,
      };

    default:
      return {
        title: 'Worker Onboarding & Site Assignment',
        role,
        steps: [
          'Ensure the worker has completed profile setup and phone verification.',
          'Create a Site Assignment linking the active project, trade, and agreed daily wage in INR.',
          'Have the worker acknowledge the assignment terms in their Worker Dashboard before logging shifts.',
        ],
        guardrailNote,
      };
  }
}

export function executeAgnesReadOnlyTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: AgnesToolExecutionContext,
): { summary: string; data: Record<string, unknown> } {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  switch (toolName) {
    case 'get_workspace_summary': {
      const focusArea =
        typeof args.focusArea === 'string' &&
        ['all', 'attendance', 'wages', 'payments', 'disputes', 'projects'].includes(args.focusArea)
          ? args.focusArea
          : 'all';

      const sanitizedSnapshot: Record<string, unknown> = {
        role: ctx.role,
        userName: ctx.userName,
        organization: ctx.organization || undefined,
        trade: ctx.trade || undefined,
        verificationStatus: ctx.verificationStatus || undefined,
        focusArea,
        metrics: ctx.contextSummary,
      };

      return {
        summary: `Checked authorized ${ctx.role} workspace metrics (${focusArea})`,
        data: sanitizedSnapshot,
      };
    }

    case 'get_otp_verification_ledger': {
      const requestedLimit =
        typeof args.limit === 'number' && Number.isFinite(args.limit)
          ? Math.max(1, Math.min(Math.floor(args.limit), 10))
          : 5;

      const events = listAgnesOtpVerificationEventsForUser(ctx.uid)
        .slice(0, requestedLimit)
        .map((ev) => ({
          eventId: ev.eventId,
          workEventId: ev.workEventId,
          assignmentId: ev.assignmentId,
          projectId: ev.projectId,
          projectName: ev.projectName,
          dateKey: ev.dateKey,
          shiftType: ev.shiftType,
          verifiedAt: ev.verifiedAt,
          locked: true,
        }));

      return {
        summary: `Checked OTP verification ledger (${events.length} recent verified event${events.length === 1 ? '' : 's'})`,
        data: {
          count: events.length,
          events,
          note:
            events.length === 0
              ? 'No recent server-recorded attendance OTP verifications found in this session ledger for your account.'
              : 'All listed entries represent OTP-confirmed and locked attendance shifts.',
        },
      };
    }

    case 'analyze_wage_and_attendance_consistency': {
      const c = ctx.contextSummary;
      const openDisputes =
        readNumericField(c, ['openDisputesCount', 'openDisputes']) ??
        readArrayLength(c, ['openDisputes', 'disputes']) ??
        0;
      const flaggedAttendance =
        readNumericField(c, ['flaggedAttendanceCount', 'flaggedAttendance']) ?? 0;
      const unverifiedShifts =
        readNumericField(c, ['unverifiedShiftsCount', 'unverifiedShifts', 'pendingOtpCount']) ?? 0;
      const pendingWorkApprovals =
        readNumericField(c, ['pendingWorkApprovalsCount', 'pendingWorkApprovals']) ?? 0;
      const anomalousPayments =
        readNumericField(c, ['anomalousPaymentsCount', 'failedPaymentsCount']) ?? 0;
      const pendingWagesInr = readNumericField(c, ['pendingWagesInr', 'pendingPayoutInr']);

      const findings: string[] = [];
      if (openDisputes > 0) {
        findings.push(`${openDisputes} open dispute(s) require neutral evidence review.`);
      }
      if (flaggedAttendance > 0) {
        findings.push(`${flaggedAttendance} attendance record(s) are currently flagged.`);
      }
      if (unverifiedShifts > 0) {
        findings.push(
          `${unverifiedShifts} attendance shift(s) still await SMS OTP confirmation and locking.`,
        );
      }
      if (pendingWorkApprovals > 0) {
        findings.push(`${pendingWorkApprovals} work submission(s) are awaiting review/approval.`);
      }
      if (anomalousPayments > 0) {
        findings.push(
          `${anomalousPayments} payment record(s) show failed/anomalous state and need gateway reference reconciliation.`,
        );
      }
      if (pendingWagesInr !== null && pendingWagesInr > 0) {
        findings.push(`Authorized snapshot reports ₹${pendingWagesInr} in pending wages.`);
      }

      const includeRecs = args.includeRecommendations !== false;
      const recommendations = includeRecs
        ? findings.length > 0
          ? [
              'Confirm unverified shifts with SMS OTP before finalizing payroll.',
              'Review flagged records and open disputes via Agnes Mediation before approving settlements.',
              'Confirm payment gateway references before retrying any failed payout.',
            ]
          : ['No obvious inconsistencies detected in the current workspace summary.']
        : [];

      return {
        summary: `Analyzed attendance and wage consistency (${findings.length} finding${findings.length === 1 ? '' : 's'})`,
        data: {
          findingsCount: findings.length,
          findings:
            findings.length > 0
              ? findings
              : ['No numerical anomalies surfaced from the provided authorized summary.'],
          recommendations,
          requiresHumanReviewForChanges: true,
        },
      };
    }

    case 'get_workflow_guide': {
      const workflow =
        typeof args.workflow === 'string' ? args.workflow : 'attendance_otp';
      const guide = buildWorkflowSteps(ctx.role, workflow);
      return {
        summary: `Loaded ${ctx.role} workflow guide: ${guide.title}`,
        data: guide,
      };
    }

    default:
      return {
        summary: `Ignored unsupported tool request (${toolName})`,
        data: {
          error: `Tool "${toolName}" is not permitted or does not exist.`,
        },
      };
  }
}
