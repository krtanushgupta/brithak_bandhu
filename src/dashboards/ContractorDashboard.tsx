import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Filter,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Star,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  appendPaymentEvent,
  associateWorkerWithContractor,
  bootstrapConnectedSiteWorkspace,
  createAttendanceRecord,
  createManagedWorker,
  createPaymentRecord,
  createSiteAssignment,
  createWorkRecord,
  getTodayDateKey,
  listAgnesCasesForRole,
  listAssignmentsForRole,
  listAttendanceForRole,
  listDisputesForRole,
  listFeedbackEntriesForUser,
  listMessagesForUser,
  listNotificationsForUser,
  listPaymentEventsForRole,
  listPaymentsForRole,
  listProjectsForRole,
  listWorkersForRole,
  listWorkRecordsForRole,
  markNotificationRead,
  sendMessageRecord,
  sendNotification,
  updateDisputeMediation,
  updatePaymentAfterGateway,
} from '../services/firestoreService';
import {
  createRazorpayOrderApi,
  fetchRouteArchitectureApi,
  generateWorkOtpApi,
  runAgnesMediationApi,
  verifyRazorpaySignatureApi,
} from '../services/apiClient';
import { AgnesDrawer } from '../components/AgnesDrawer';
import { DemoPersonaSwitcher } from '../components/DemoPersonaSwitcher';
import { FeedbackDashboardPanel } from '../components/FeedbackDashboardPanel';
import { OperationalIntelligencePanel } from '../components/OperationalIntelligencePanel';
import { UnifiedNotificationCenter } from '../components/UnifiedNotificationCenter';
import {
  analyzeOperationalAnomalies,
  buildInitialSimulatedFaceEvents,
  type SimulatedFaceVerificationEvent,
} from '../utils/attendanceIntelligence';
import { computeFeedbackAnalytics } from '../utils/feedbackAnalytics';
import {
  classifyWorkerCategory,
  computeShiftWageInr,
  computeWageReconciliation,
} from '../utils/wageLedger';
import {
  validateAssignmentConsistency,
  validateBoundedText,
  validateDailyWageInr,
  validateShiftDateKey,
} from '../utils/smartFormValidation';
import {
  AgnesFloatingCompanion,
  AgnesMascot,
  deriveAgnesSystemState,
  useAgnesHoverContext,
} from '../components/agnes';
import { EraSwitcher } from '../components/EraSwitcher';
import { useVisualEra } from '../hooks/useVisualEra';
import { StatusText } from '../components/StatusText';
import {
  AgnesContextualPanel,
  AttendanceTrendChart,
  SiteActivityTimeline,
  WageExpenditureSummary,
  WorkforceDistributionChart,
  type WorkforceSlice,
} from '../components/CommandCharts';
import {
  BB_EASE,
  DotMatrixSurface,
  GlassAmbientBackdrop,
  MagneticButton,
  ScrollProgressBar,
} from '../components/ui/MotionPrimitives';
import type {
  AgnesCaseRecord,
  AttendanceRecord,
  DisputeRecord,
  FeedbackEntryRecord,
  MessageRecord,
  NotificationRecord,
  PaymentEvent,
  PaymentRecord,
  ProjectRecord,
  SiteAssignment,
  WorkerCategory,
  WorkerProfile,
  WorkRecord,
} from '../types';

type ContractorTab =
  | 'overview'
  | 'workforce'
  | 'attendance'
  | 'payments'
  | 'disputes'
  | 'messages'
  | 'feedback';

interface RazorpayCheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (res: unknown) => void) => void;
    };
  }
}

export function ContractorDashboard() {
  const {
    firebaseUser,
    account,
    canSwitchDemoPersonas,
    activeDemoPersona,
    setDemoPersona,
    configStatus,
    logout,
  } = useAuth();
  const hoverCtx = useAgnesHoverContext();
  const { era } = useVisualEra();
  const [tab, setTab] = useState<ContractorTab>('overview');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [distMode, setDistMode] = useState<'site' | 'trade'>('site');
  const [loading, setLoading] = useState(true);
  const [agnesOpen, setAgnesOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [rosterSearch, setRosterSearch] = useState('');
  const [verFilter, setVerFilter] = useState<string>('all');
  const [crewCategoryFilter, setCrewCategoryFilter] = useState<'all' | WorkerCategory>('all');
  const [attStatusFilter, setAttStatusFilter] = useState<string>('all');

  // Real Firestore collections
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [workers, setWorkers] = useState<WorkerProfile[]>([]);
  const [assignments, setAssignments] = useState<SiteAssignment[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [workRecords, setWorkRecords] = useState<WorkRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentEvents, setPaymentEvents] = useState<PaymentEvent[]>([]);
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [agnesCases, setAgnesCases] = useState<AgnesCaseRecord[]>([]);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [feedbackEntries, setFeedbackEntries] = useState<FeedbackEntryRecord[]>([]);
  const [simulatedFaceEvents, setSimulatedFaceEvents] = useState<SimulatedFaceVerificationEvent[]>(
    () => buildInitialSimulatedFaceEvents(),
  );
  const [routeInfo, setRouteInfo] = useState<{
    routeEnabled: boolean;
    collectionGatewayConfigured: boolean;
    webhookConfigured: boolean;
    model: string;
    distinctionNote: string;
  } | null>(null);

  // Worker onboarding form (Skilled vs Profile-Less Dihadi)
  const [newWorkerCategory, setNewWorkerCategory] = useState<WorkerCategory>('skilled');
  const [newWorkerName, setNewWorkerName] = useState('');
  const [newWorkerTrade, setNewWorkerTrade] = useState('Masonry & Plastering');
  const [newWorkerSkills, setNewWorkerSkills] = useState('Brick Masonry, Plastering');
  const [newWorkerExpYears, setNewWorkerExpYears] = useState('4');
  const [newWorkerWage, setNewWorkerWage] = useState('850');
  const [assignProjectId, setAssignProjectId] = useState('');
  const [assignWorkerId, setAssignWorkerId] = useState('');

  // Attendance & Work Record form
  const [attAssignmentId, setAttAssignmentId] = useState('');
  const [attShiftType, setAttShiftType] = useState<'Full Day' | 'Half Day' | 'Overtime'>('Full Day');
  const [quickMarkingId, setQuickMarkingId] = useState<string | null>(null);
  const [activeOtp, setActiveOtp] = useState<{
    attendanceId: string;
    workerName: string;
    otpId: string;
    maskedDestination: string;
    expiresAt: string;
  } | null>(null);
  const [otpRecipientPhone, setOtpRecipientPhone] = useState('');
  const [dispatchingOtpId, setDispatchingOtpId] = useState<string | null>(null);

  const [workAssignmentId, setWorkAssignmentId] = useState('');
  const [workTaskTitle, setWorkTaskTitle] = useState('');
  const [workSummary, setWorkSummary] = useState('');
  const [workAgreedWage, setWorkAgreedWage] = useState('850');

  // Payment form
  const [payAssignmentId, setPayAssignmentId] = useState('');
  const [payAmount, setPayAmount] = useState('850');
  const [payBusy, setPayBusy] = useState(false);

  // Dispute & Message forms
  const [responseMap, setResponseMap] = useState<Record<string, string>>({});
  const [msgProjectId, setMsgProjectId] = useState('');
  const [msgBody, setMsgBody] = useState('');

  const uid = firebaseUser?.uid || '';
  const todayKey = getTodayDateKey();

  const loadData = useCallback(async () => {
    if (!uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [proj, wrk, asgn, att, wrec, pay, pevt, disp, cases, msgs, routeRes, fbks, notifs] =
        await Promise.all([
          listProjectsForRole(uid, 'contractor'),
          listWorkersForRole(uid, 'contractor'),
          listAssignmentsForRole(uid, 'contractor'),
          listAttendanceForRole(uid, 'contractor'),
          listWorkRecordsForRole(uid, 'contractor'),
          listPaymentsForRole(uid, 'contractor'),
          listPaymentEventsForRole(uid, 'contractor'),
          listDisputesForRole(uid, 'contractor'),
          listAgnesCasesForRole(uid, 'contractor'),
          listMessagesForUser(uid),
          fetchRouteArchitectureApi().catch(() => null),
          listFeedbackEntriesForUser(uid).catch(() => []),
          listNotificationsForUser(uid).catch(() => []),
        ]);
      setProjects(proj);
      setWorkers(wrk);
      setAssignments(asgn);
      setAttendance(att);
      setWorkRecords(wrec);
      setPayments(pay);
      setPaymentEvents(pevt);
      setDisputes(disp);
      setAgnesCases(cases);
      setMessages(msgs);
      setFeedbackEntries(fbks);
      setNotifications(notifs);
      if (routeRes) setRouteInfo(routeRes.architecture);
      if (proj[0] && !assignProjectId) setAssignProjectId(proj[0].id);
      if (proj[0] && !msgProjectId) setMsgProjectId(proj[0].id);
      if (asgn[0] && !attAssignmentId) setAttAssignmentId(asgn[0].id);
      if (asgn[0] && !workAssignmentId) setWorkAssignmentId(asgn[0].id);
      if (asgn[0] && !payAssignmentId) setPayAssignmentId(asgn[0].id);
    } finally {
      setLoading(false);
    }
  }, [uid, assignProjectId, msgProjectId, attAssignmentId, workAssignmentId, payAssignmentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Scoped datasets by selected project filter
  const scopedProjects = useMemo(
    () =>
      selectedProjectId !== 'all'
        ? projects.filter((p) => p.id === selectedProjectId)
        : projects,
    [projects, selectedProjectId],
  );
  const scopedAssignments = useMemo(
    () =>
      selectedProjectId !== 'all'
        ? assignments.filter((a) => a.projectId === selectedProjectId)
        : assignments,
    [assignments, selectedProjectId],
  );
  const scopedAttendance = useMemo(
    () =>
      selectedProjectId !== 'all'
        ? attendance.filter((a) => a.projectId === selectedProjectId)
        : attendance,
    [attendance, selectedProjectId],
  );
  const scopedWorkRecords = useMemo(
    () =>
      selectedProjectId !== 'all'
        ? workRecords.filter((w) => w.projectId === selectedProjectId)
        : workRecords,
    [workRecords, selectedProjectId],
  );
  const scopedPayments = useMemo(
    () =>
      selectedProjectId !== 'all'
        ? payments.filter((p) => p.projectId === selectedProjectId)
        : payments,
    [payments, selectedProjectId],
  );
  const scopedDisputes = useMemo(
    () =>
      selectedProjectId !== 'all'
        ? disputes.filter((d) => d.projectId === selectedProjectId)
        : disputes,
    [disputes, selectedProjectId],
  );

  // Workforce Operations KPIs + Real Today's Present vs Absent Roll-Call
  const ops = useMemo(() => {
    const activeAssignments = scopedAssignments.filter((a) => a.status !== 'Completed');
    const todayAttendance = scopedAttendance.filter((a) => a.dateKey === todayKey);
    const presentWorkerIds = new Set(todayAttendance.map((a) => a.workerId));

    const presentAssignments = activeAssignments.filter((a) => presentWorkerIds.has(a.workerId));
    const absentAssignments = activeAssignments.filter((a) => !presentWorkerIds.has(a.workerId));

    const pendingWorkConfirmations =
      scopedAttendance.filter((a) => !a.otpVerified && !a.locked && a.status === 'Marked').length +
      scopedWorkRecords.filter((w) => w.builderReviewStatus === 'Pending').length;

    const totalDisbursed = scopedPayments
      .filter((p) => p.status === 'Successful')
      .reduce((s, p) => s + p.amountInr, 0);

    const accruedWages = scopedAttendance.reduce((s, a) => s + a.wageEarnedInr, 0);
    const inFlightPayments = scopedPayments
      .filter((p) => p.status === 'Created' || p.status === 'Pending' || p.status === 'Processing')
      .reduce((s, p) => s + p.amountInr, 0);
    const pendingWages = Math.max(inFlightPayments, Math.max(0, accruedWages - totalDisbursed));

    const verifiedShifts = scopedAttendance.filter(
      (a) => a.otpVerified || a.status === 'Verified' || a.status === 'OTP Confirmed',
    ).length;

    const openDisputes = scopedDisputes.filter((d) => d.status !== 'Resolved').length;

    return {
      activeWorkforce: activeAssignments.length,
      presentTodayCount: presentAssignments.length,
      absentTodayCount: absentAssignments.length,
      presentAssignments,
      absentAssignments,
      pendingWorkConfirmations,
      totalDisbursed,
      pendingWages,
      verifiedShifts,
      openDisputes,
    };
  }, [scopedAssignments, scopedAttendance, scopedWorkRecords, scopedPayments, scopedDisputes, todayKey]);

  const feedbackAnalytics = useMemo(
    () => computeFeedbackAnalytics(feedbackEntries),
    [feedbackEntries],
  );

  const assignmentConsistencyCheck = useMemo(
    () =>
      validateAssignmentConsistency({
        projectId: assignProjectId,
        workerId: assignWorkerId,
        existingAssignments: assignments,
      }),
    [assignProjectId, assignWorkerId, assignments],
  );

  const agnesSystemState = useMemo(
    () =>
      deriveAgnesSystemState({
        role: 'contractor',
        isBusy: Boolean(quickMarkingId),
        feedbackType: feedback?.type ?? null,
        openDisputesCount: ops.openDisputes,
        anomalousPaymentsCount: scopedPayments.filter(
          (p) => p.status === 'Failed' || p.status === 'Under Review',
        ).length,
        flaggedAttendanceCount: scopedAttendance.filter((a) => a.status === 'Flagged').length,
        unverifiedShiftsCount: ops.pendingWorkConfirmations,
        averageFeedbackRating:
          feedbackAnalytics.totalCount > 0 ? feedbackAnalytics.averageRating : null,
        lowFeedbackCount: feedbackAnalytics.lowRatingCount,
      }),
    [quickMarkingId, feedback, ops, scopedPayments, scopedAttendance, feedbackAnalytics],
  );

  // Workforce Distribution Slices (By Site or By Trade)
  const workforceSlices = useMemo<WorkforceSlice[]>(() => {
    if (distMode === 'site') {
      return projects.map((p) => {
        const list = assignments.filter((a) => a.projectId === p.id);
        return {
          id: p.id,
          label: p.name,
          sublabel: `${p.siteCode} · ${p.siteLocation}`,
          count: list.length,
          dailyRunRateInr: list.reduce((s, a) => s + a.dailyWageInr, 0),
        };
      });
    }
    const byTrade = new Map<string, { count: number; runRate: number }>();
    for (const a of scopedAssignments) {
      const prev = byTrade.get(a.trade) || { count: 0, runRate: 0 };
      prev.count += 1;
      prev.runRate += a.dailyWageInr || 0;
      byTrade.set(a.trade, prev);
    }
    return Array.from(byTrade.entries())
      .map(([trade, val]) => ({
        id: trade,
        label: trade,
        sublabel: 'Active site trade allocation',
        count: val.count,
        dailyRunRateInr: val.runRate,
      }))
      .sort((a, b) => b.count - a.count);
  }, [distMode, projects, assignments, scopedAssignments]);

  // Filtered Roster & Attendance + Reconciliation & Operational Intelligence
  const filteredWorkers = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return workers.filter((w) => {
      if (verFilter !== 'all' && w.verificationStatus !== verFilter) return false;
      const cat = classifyWorkerCategory(w.trade, w.workerCategory);
      if (crewCategoryFilter !== 'all' && cat !== crewCategoryFilter) return false;
      if (!q) return true;
      return w.displayName.toLowerCase().includes(q) || w.trade.toLowerCase().includes(q);
    });
  }, [workers, verFilter, crewCategoryFilter, rosterSearch]);

  const wageReconciliation = useMemo(
    () => computeWageReconciliation(scopedAttendance, scopedPayments, scopedAssignments),
    [scopedAttendance, scopedPayments, scopedAssignments],
  );

  const operationalAnomalies = useMemo(
    () =>
      analyzeOperationalAnomalies({
        assignments: scopedAssignments,
        attendance: scopedAttendance,
        workRecords: scopedWorkRecords,
        payments: scopedPayments,
        disputes: scopedDisputes,
      }),
    [scopedAssignments, scopedAttendance, scopedWorkRecords, scopedPayments, scopedDisputes],
  );

  const selectedAttAssignment = useMemo(
    () => assignments.find((a) => a.id === attAssignmentId) || null,
    [assignments, attAssignmentId],
  );

  const filteredAttendance = useMemo(() => {
    if (attStatusFilter === 'all') return scopedAttendance;
    return scopedAttendance.filter((a) => a.status === attStatusFilter);
  }, [scopedAttendance, attStatusFilter]);

  // Handlers
  const handleAddWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const isDihadi = newWorkerCategory === 'profileless_dihadi';
    try {
      await createManagedWorker({
        contractorId: uid,
        builderId: projects[0]?.builderId || '',
        displayName: newWorkerName,
        trade: isDihadi ? 'Daily-Wage Dihadi Helper (Zero-Profile)' : newWorkerTrade,
        workerCategory: newWorkerCategory,
        skills: isDihadi
          ? []
          : newWorkerSkills
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
        experienceYears: isDihadi ? 0 : Number(newWorkerExpYears) || 0,
        dailyWageInr: Number(newWorkerWage) || (isDihadi ? 650 : 850),
      });
      setNewWorkerName('');
      setFeedback({
        type: 'ok',
        text: isDihadi
          ? 'Profile-Less Dihadi worker added instantly with zero-profile entry.'
          : 'Skilled worker profile added to your contractor roster.',
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to add worker.',
      });
    }
  };

  const handleAssignWorkerToProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const project = projects.find((p) => p.id === assignProjectId);
    const worker = workers.find((w) => w.userId === assignWorkerId || w.id === assignWorkerId);
    if (!project || !worker) {
      setFeedback({ type: 'err', text: 'Select both an active project and a worker.' });
      return;
    }
    setFeedback(null);
    try {
      if (worker.contractorId !== uid) {
        await associateWorkerWithContractor(worker.id, uid, project.builderId, worker.dailyWageInr);
      }
      await createSiteAssignment({
        project,
        contractorId: uid,
        contractorName: account?.displayName || 'Contractor',
        worker,
      });
      await sendNotification({
        recipientId: worker.userId,
        senderId: uid,
        title: `Assigned to ${project.name}`,
        body: `Daily wage ₹${worker.dailyWageInr}. Open Bhritak Bandhu to acknowledge your assignment.`,
        category: 'Attendance',
      }).catch(() => undefined);
      setFeedback({ type: 'ok', text: `${worker.displayName} assigned to ${project.name}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Assignment failed.' });
    }
  };

  const handleQuickMarkPresent = async (assignment: SiteAssignment) => {
    setQuickMarkingId(assignment.id);
    setFeedback(null);
    try {
      await createAttendanceRecord({
        assignment,
        dateKey: todayKey,
        shiftType: 'Full Day',
        recordedByUid: uid,
        evidenceSource: 'Contractor',
      });
      setFeedback({
        type: 'ok',
        text: `Marked Full Day attendance for ${assignment.workerName} (${todayKey}).`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not mark attendance.',
      });
    } finally {
      setQuickMarkingId(null);
    }
  };

  const handleRecordAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    const assignment = assignments.find((a) => a.id === attAssignmentId);
    if (!assignment) return;
    setFeedback(null);
    try {
      await createAttendanceRecord({
        assignment,
        dateKey: todayKey,
        shiftType: attShiftType,
        recordedByUid: uid,
        evidenceSource: 'Contractor',
      });
      setFeedback({ type: 'ok', text: `Attendance recorded for ${assignment.workerName}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Attendance failed.' });
    }
  };

  const handleGenerateOtp = async (rec: AttendanceRecord) => {
    setFeedback(null);
    setDispatchingOtpId(rec.id);
    try {
      const res = await generateWorkOtpApi({
        workEventId: rec.id,
        workerId: rec.workerId,
        workerName: rec.workerName,
        assignmentId: rec.assignmentId,
        projectId: rec.projectId,
        projectName: rec.projectName,
        builderId: rec.builderId,
        dateKey: rec.dateKey,
        shiftType: rec.shiftType,
        dailyWageInr: rec.wageEarnedInr,
        workerPhone: otpRecipientPhone.trim() || undefined,
      });
      setActiveOtp({
        attendanceId: rec.id,
        workerName: rec.workerName,
        otpId: res.otpId,
        maskedDestination: res.maskedDestination,
        expiresAt: res.expiresAt,
      });
      setTab('attendance');
      setFeedback({
        type: 'ok',
        text: `Attendance OTP dispatched via SMS to ${res.maskedDestination} (Ref: ${res.otpId}). Only ${rec.workerName} can verify this code from their Worker Dashboard.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'OTP dispatch failed.',
      });
    } finally {
      setDispatchingOtpId(null);
    }
  };

  const handleSubmitWorkRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    const assignment = assignments.find((a) => a.id === workAssignmentId);
    if (!assignment) return;
    setFeedback(null);
    try {
      await createWorkRecord({
        assignment,
        taskTitle: workTaskTitle,
        workSummary,
        agreedWageInr: Number(workAgreedWage) || assignment.dailyWageInr,
        dateKey: todayKey,
      });
      setWorkTaskTitle('');
      setWorkSummary('');
      setFeedback({ type: 'ok', text: 'Work completion record submitted for Builder review.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save work record.',
      });
    }
  };

  const handleInitiateRazorpayPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const assignment = assignments.find((a) => a.id === payAssignmentId);
    const amountInr = Math.round(Number(payAmount));
    if (!assignment || !Number.isFinite(amountInr) || amountInr < 1) {
      setFeedback({
        type: 'err',
        text: 'Select a valid worker assignment and positive INR wage amount.',
      });
      return;
    }

    setPayBusy(true);
    setFeedback(null);
    try {
      const { id: paymentDocId, internalPaymentId } = await createPaymentRecord({
        workerId: assignment.workerId,
        workerName: assignment.workerName,
        contractorId: uid,
        contractorName: account?.displayName || 'Contractor',
        builderId: assignment.builderId,
        projectId: assignment.projectId,
        projectName: assignment.projectName,
        amountInr,
        initialStatus: 'Created',
      });

      let orderData;
      try {
        orderData = await createRazorpayOrderApi({
          internalPaymentId,
          amountInr,
          workerId: assignment.workerId,
          projectId: assignment.projectId,
        });
        if (!orderData?.orderId) {
          throw new Error(
            'Razorpay gateway did not return a valid order ID. Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server.',
          );
        }
      } catch (orderErr) {
        await updatePaymentAfterGateway(paymentDocId, { status: 'Pending' });
        await appendPaymentEvent({
          paymentId: paymentDocId,
          workerId: assignment.workerId,
          contractorId: uid,
          builderId: assignment.builderId,
          actorUid: uid,
          eventType: 'GATEWAY_CONFIGURATION_REQUIRED',
          statusAfter: 'Pending',
          details:
            orderErr instanceof Error
              ? orderErr.message
              : 'Razorpay credentials must be configured before checkout.',
        });
        setFeedback({
          type: 'err',
          text:
            orderErr instanceof Error
              ? `${orderErr.message} Internal record ${internalPaymentId} saved as Pending (never fabricated as Successful).`
              : 'Razorpay gateway is not configured.',
        });
        await loadData();
        setPayBusy(false);
        return;
      }

      const routeMode = orderData.routeTransferMode || 'collection_pending_route_onboarding';
      await updatePaymentAfterGateway(paymentDocId, {
        razorpayOrderId: orderData.orderId,
        status: 'Processing',
        routeMode,
      });
      await appendPaymentEvent({
        paymentId: paymentDocId,
        workerId: assignment.workerId,
        contractorId: uid,
        builderId: assignment.builderId,
        actorUid: uid,
        eventType: 'RAZORPAY_ORDER_CREATED',
        statusAfter: 'Processing',
        details: `Created Razorpay order ${orderData.orderId} (${routeMode}).`,
      });

      if (!window.Razorpay) {
        setFeedback({
          type: 'err',
          text: 'Razorpay Checkout SDK script is still loading. Please retry in a moment.',
        });
        setPayBusy(false);
        return;
      }

      const rzp = new window.Razorpay({
        key: orderData.keyId,
        amount: orderData.amountPaise,
        currency: orderData.currency,
        name: 'Bhritak Bandhu',
        description: `Wage payout to ${assignment.workerName} (${assignment.projectName})`,
        order_id: orderData.orderId,
        handler: async (response: RazorpayCheckoutResponse) => {
          try {
            const verified = await verifyRazorpaySignatureApi({
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
              expectedAmountInr: amountInr,
            });
            await updatePaymentAfterGateway(paymentDocId, {
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              status: verified.status,
              transactionReference: verified.transactionReference,
              verificationHash: verified.verificationHash,
            });
            await appendPaymentEvent({
              paymentId: paymentDocId,
              workerId: assignment.workerId,
              contractorId: uid,
              builderId: assignment.builderId,
              actorUid: uid,
              eventType: 'SERVER_SIGNATURE_RECONCILED',
              statusAfter: verified.status,
              details: `Verified HMAC & Razorpay status (${verified.razorpayStatus}). Ref: ${verified.transactionReference}`,
            });
            setFeedback({
              type: 'ok',
              text: `Payment reconciled via Razorpay API with status: ${verified.status} (Ref: ${verified.transactionReference}).`,
            });
            await loadData();
          } catch (verErr) {
            await updatePaymentAfterGateway(paymentDocId, { status: 'Under Review' });
            setFeedback({
              type: 'err',
              text:
                verErr instanceof Error
                  ? verErr.message
                  : 'Signature verification failed; payment flagged Under Review.',
            });
            await loadData();
          }
        },
        theme: { color: '#DC2626' },
      });

      rzp.on('payment.failed', async () => {
        await updatePaymentAfterGateway(paymentDocId, { status: 'Failed' });
        await appendPaymentEvent({
          paymentId: paymentDocId,
          workerId: assignment.workerId,
          contractorId: uid,
          builderId: assignment.builderId,
          actorUid: uid,
          eventType: 'RAZORPAY_PAYMENT_FAILED',
          statusAfter: 'Failed',
          details: 'Razorpay checkout reported payment failure.',
        });
        setFeedback({
          type: 'err',
          text: 'Razorpay payment failed and was logged to the audit trail.',
        });
        await loadData();
      });

      rzp.open();
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Payment initiation error.',
      });
    } finally {
      setPayBusy(false);
    }
  };

  const handleRespondAndMediateDispute = async (d: DisputeRecord) => {
    const reply = (responseMap[d.id] || '').trim();
    if (!reply) {
      setFeedback({ type: 'err', text: 'Enter your factual response before submitting.' });
      return;
    }
    setFeedback(null);
    try {
      const med = await runAgnesMediationApi({
        disputeTitle: d.title,
        disputeCategory: d.category,
        claimDescription: `${d.description}\n\nContractor Response: ${reply}`,
        disputedAmountInr: d.disputedAmountInr,
        attendanceRecords: attendance.filter((a) => a.workerId === d.workerId).slice(0, 10),
        workRecords: workRecords.filter((w) => w.workerId === d.workerId).slice(0, 10),
        paymentRecords: payments.filter((p) => p.workerId === d.workerId).slice(0, 10),
      });
      await updateDisputeMediation(d.id, {
        contractorResponse: reply,
        agnesSummary: med.neutralSummary,
        agnesRecommendation: med.recommendedResolution,
        status: med.escalateToHuman ? 'Human Review Required' : 'Agnes Mediating',
        requiresHumanReview: med.escalateToHuman,
      });
      setFeedback({ type: 'ok', text: 'Response saved and Agnes neutral mediation updated.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update dispute.',
      });
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const project = projects.find((p) => p.id === msgProjectId);
    if (!project || !msgBody.trim()) return;
    try {
      await sendMessageRecord({
        projectId: project.id,
        senderId: uid,
        senderName: account?.displayName || 'Contractor',
        senderRole: 'contractor',
        recipientId: project.builderId,
        recipientName: project.builderName,
        body: msgBody.trim(),
      });
      setMsgBody('');
      setFeedback({ type: 'ok', text: `Message sent to ${project.builderName}.` });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to send message.',
      });
    }
  };

  const handleBootstrapSample = async () => {
    if (!uid || !account) return;
    setLoading(true);
    try {
      await bootstrapConnectedSiteWorkspace({
        uid,
        displayName: account.displayName,
        role: 'contractor',
      });
      setFeedback({
        type: 'ok',
        text: 'Development sample site (CR-HTB-26), worker roster, and shift records loaded.',
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to seed sample workspace.',
      });
      setLoading(false);
    }
  };

  const openPayForAssignment = (assignment: SiteAssignment) => {
    setPayAssignmentId(assignment.id);
    setPayAmount(String(assignment.dailyWageInr));
    setTab('payments');
  };

  const navigateFromPanel = (target: string) => {
    if (target === 'attendance' || target === 'audit') setTab('attendance');
    else if (target === 'payments') setTab('payments');
    else if (target === 'disputes') setTab('disputes');
    else if (target === 'workforce') setTab('workforce');
    else setTab('overview');
  };

  const navItems: {
    id: ContractorTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'overview', label: 'Operations Overview', icon: LayoutDashboard },
    { id: 'workforce', label: 'Workforce & Roster', icon: Users, count: workers.length },
    {
      id: 'attendance',
      label: 'Attendance & OTP',
      icon: CalendarCheck,
      count: ops.pendingWorkConfirmations || undefined,
    },
    { id: 'payments', label: 'Wage Payments', icon: CreditCard },
    {
      id: 'disputes',
      label: 'Disputes',
      icon: AlertTriangle,
      count: ops.openDisputes || undefined,
    },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    {
      id: 'feedback',
      label: 'Feedback & Mood',
      icon: Star,
      count: feedbackEntries.length || undefined,
    },
  ];

  const contractorNavHoverDetail: Record<ContractorTab, string> = {
    overview: 'Daily crew attendance summary, active site assignments, and wage settlement health.',
    workforce: 'Onboard Skilled and Profile-Less Dihadi workers and allocate them to active sites.',
    attendance: 'Mark shifts, dispatch single-use 6-digit Attendance OTPs, and submit work logs.',
    payments: 'Initiate Razorpay wage payouts and verify immutable disbursement receipts.',
    disputes: 'Respond factually to worker disputes and invoke neutral Agnes AI mediation.',
    messages: 'Communicate site progress and wage clearance requests directly to the Builder.',
    feedback: 'Track site ratings, sentiment breakdown, and live rating-driven Agnes mood.',
  };

  return (
    <div
      data-bb-era={era}
      className="min-h-screen bg-[#07070B] text-zinc-100 flex relative overflow-x-clip"
    >
      <ScrollProgressBar tone="dark" />
      <GlassAmbientBackdrop theme="dark" />

      {/* CODE RED Glassmorphism Contractor Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-[#0D0E14]/92 backdrop-blur-xl border-r border-white/[0.1] flex-col justify-between relative z-20">
        <div className="p-5 space-y-6">
          <div className="space-y-1">
            <div className="font-display text-lg font-extrabold tracking-tight text-white">
              Bhritak <span className="text-red-500">Bandhu</span>
            </div>
            <div className="text-xs text-zinc-400 truncate">
              Contractor Ops · {account?.organization || account?.displayName}
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  onMouseEnter={() =>
                    hoverCtx?.scheduleHoverExplanation({
                      id: `contractor-nav-${item.id}`,
                      title: item.label,
                      detail: contractorNavHoverDetail[item.id],
                      state: item.id === 'disputes' && ops.openDisputes > 0 ? 'warning' : 'listening',
                    })
                  }
                  onMouseLeave={() => hoverCtx?.clearHoverExplanation(`contractor-nav-${item.id}`)}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-red-600/18 text-white border border-red-500/40'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.06] border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-red-400' : ''}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span className="font-mono text-xs text-zinc-400 tabular-nums">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Assigned Sites Quick Filter */}
          {projects.length > 0 && (
            <div className="pt-4 border-t border-white/[0.07] space-y-2">
              <div className="text-[11px] font-medium text-zinc-500 px-2">Assigned Sites</div>
              <button
                type="button"
                onClick={() => setSelectedProjectId('all')}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                  selectedProjectId === 'all'
                    ? 'bg-white/10 text-white'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                All Sites ({projects.length})
              </button>
              {projects.slice(0, 5).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedProjectId(p.id)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 ${
                    selectedProjectId === p.id
                      ? 'bg-red-600/20 text-white border border-red-500/35'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="truncate">{p.name}</span>
                  <span className="font-mono text-[10px] text-zinc-500 shrink-0">{p.siteCode}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="p-5 border-t border-white/[0.09] space-y-3">
          <EraSwitcher compact />
          <MagneticButton
            type="button"
            onClick={() => setAgnesOpen(true)}
            className="w-full py-2.5 px-3 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <AgnesMascot state={agnesSystemState} size="xs" theme="dark" interactive={false} />
            <span>Open Agnes Guide</span>
          </MagneticButton>
          <button
            type="button"
            onClick={logout}
            className="w-full py-2 px-3 text-xs text-zinc-400 hover:text-white flex items-center justify-center gap-2 rounded-xl hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Operations Canvas */}
      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        {/* Frosted-Glass Command Header */}
        <header className="sticky top-0 z-20 bg-[#08080D]/72 backdrop-blur-2xl border-b border-white/[0.1] px-4 sm:px-6 lg:px-8">
          <div className="h-16 flex items-center justify-between gap-4 max-w-[1600px] mx-auto">
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-zinc-400 hidden sm:inline">Contractor</span>
              <span className="text-zinc-600 hidden sm:inline">/</span>
              <span className="font-display font-bold text-white truncate">
                {navItems.find((n) => n.id === tab)?.label}
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {projects.length > 0 && (
                <div className="hidden md:flex items-center gap-1.5 bg-white/[0.05] backdrop-blur-md border border-white/[0.11] rounded-xl px-2.5 h-9">
                  <Filter className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <select
                    aria-label="Filter by assigned project"
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="bg-transparent text-xs text-zinc-100 focus:outline-none max-w-[180px]"
                  >
                    <option value="all" className="bg-[#121218]">
                      All Assigned Sites ({projects.length})
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#121218]">
                        {p.siteCode} · {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {canSwitchDemoPersonas && (
                <div className="hidden xl:flex">
                  <DemoPersonaSwitcher
                    activePersona={activeDemoPersona}
                    onSelect={setDemoPersona}
                    theme="dark"
                  />
                </div>
              )}

              <UnifiedNotificationCenter
                theme="dark"
                role="contractor"
                notifications={notifications}
                onMarkNotificationRead={(id) => {
                  void markNotificationRead(id).then(() => loadData());
                }}
                simulatedFaceEvents={simulatedFaceEvents}
                onSimulatedFaceEventsChange={setSimulatedFaceEvents}
                attendance={scopedAttendance}
                onReviewAttendance={() => setTab('attendance')}
                onNavigateCategory={(cat) => {
                  if (cat === 'Payment') setTab('payments');
                  else if (cat === 'Dispute') setTab('disputes');
                  else setTab('attendance');
                }}
              />

              <div
                onMouseEnter={() =>
                  hoverCtx?.scheduleHoverExplanation({
                    id: 'contractor-pay-wage',
                    title: 'Disburse Verified Wage',
                    detail:
                      'Opens the Razorpay wage disbursement ledger where completed payouts reconcile via backend signature verification.',
                    state: 'listening',
                  })
                }
                onMouseLeave={() => hoverCtx?.clearHoverExplanation('contractor-pay-wage')}
              >
                <MagneticButton
                  type="button"
                  onClick={() => setTab('payments')}
                  className="min-h-[36px] px-3.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Pay Wage</span>
                </MagneticButton>
              </div>

              <button
                type="button"
                onClick={() => void loadData()}
                aria-label="Sync contractor data"
                className="min-h-[36px] px-2.5 rounded-xl bg-white/[0.04] border border-white/[0.11] hover:bg-white/[0.09] text-xs text-zinc-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setAgnesOpen(true)}
                className="lg:hidden min-h-[36px] pl-2 pr-3 rounded-xl bg-white/[0.09] border border-white/[0.12] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <AgnesMascot state={agnesSystemState} size="xs" theme="dark" interactive={false} />
                <span>Agnes</span>
              </button>
            </div>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="lg:hidden border-b border-white/[0.09] bg-white/[0.02] backdrop-blur-xl px-4 py-2 flex items-center gap-1.5 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id ? 'bg-red-600 text-white' : 'bg-white/[0.05] text-zinc-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto space-y-6">
          <AnimatePresence>
            {feedback && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: BB_EASE }}
                className={`p-4 rounded-2xl text-sm flex items-center justify-between gap-3 border backdrop-blur-xl ${
                  feedback.type === 'ok'
                    ? 'bg-teal-950/60 border-teal-400/40 text-teal-100'
                    : 'bg-rose-950/60 border-rose-500/45 text-rose-100'
                }`}
              >
                <span>{feedback.text}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="text-xs underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 7-Metric Frosted-Glass Workforce Operations Command Strip */}
          <DotMatrixSurface
            theme="dark"
            accent="crimson"
            className="rounded-2xl bb-glass-dark"
          >
            <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
            <div className="p-4 space-y-1">
              <div className="text-xs text-zinc-400">Assigned Sites</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums">
                {scopedProjects.length}
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-xs text-zinc-400">Active Workforce</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums">
                {ops.activeWorkforce}
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-xs text-zinc-400">Today&apos;s Attendance</div>
              <div className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                {ops.presentTodayCount}
                <span className="text-xs font-normal text-zinc-500 ml-1">present</span>
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-xs text-zinc-400">Workers Absent</div>
              <div
                className={`font-mono text-2xl font-bold tabular-nums ${
                  ops.absentTodayCount > 0 ? 'text-amber-400' : 'text-zinc-300'
                }`}
              >
                {ops.absentTodayCount}
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-xs text-zinc-400">Pending Confirmations</div>
              <div
                className={`font-mono text-2xl font-bold tabular-nums ${
                  ops.pendingWorkConfirmations > 0 ? 'text-amber-400' : 'text-white'
                }`}
              >
                {ops.pendingWorkConfirmations}
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-xs text-zinc-400">Verified Disbursed</div>
              <div className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                ₹{ops.totalDisbursed.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-xs text-zinc-400">OTP / Builder Verified</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums">
                {ops.verifiedShifts}
                <span className="text-xs font-normal text-zinc-500">
                  /{scopedAttendance.length}
                </span>
              </div>
            </div>
            </section>
          </DotMatrixSurface>

          {loading ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-zinc-400">
              <Loader2 className="w-6 h-6 animate-spin text-red-400" />
              <span className="text-sm">Synchronizing workforce operations from Firestore...</span>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {/* TAB 1: WORKFORCE OPERATIONS COMMAND OVERVIEW */}
              {tab === 'overview' && (
                <motion.div
                  key="contractor-overview"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="space-y-6"
                >
                  {projects.length === 0 && (
                    <div className="p-6 rounded-2xl bb-glass-dark-crimson flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h2 className="font-display text-lg font-bold text-white">
                          Initialize Your Workforce Operations Desk
                        </h2>
                        <p className="text-xs text-zinc-400 max-w-2xl">
                          Load clearly labelled development sample data (CR-HTB-26) in Firestore to
                          test daily roll-call, 6-digit OTP shift verification, Razorpay wage
                          payouts, and Agnes guidance.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleBootstrapSample}
                        className="px-4 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4" />
                        <span>Load Sample Site Data</span>
                      </button>
                    </div>
                  )}

                  {/* Row 1: Today's Roll-Call + Attendance Trend + Workforce Distribution */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                    {/* Left 7 Columns: Today's Roll Call & Attendance Trend */}
                    <div className="xl:col-span-7 space-y-6">
                      {/* Today's Roll-Call (Present vs Absent Workers) */}
                      <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h3 className="font-display text-base font-bold text-white">
                              Today&apos;s Roll-Call ({todayKey})
                            </h3>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Live comparison of active assignments vs shifts marked today
                            </p>
                          </div>
                          <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                            <span className="inline-flex items-center gap-1.5 text-emerald-400">
                              <UserCheck className="w-3.5 h-3.5" />
                              {ops.presentTodayCount} Present
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-amber-400">
                              <UserX className="w-3.5 h-3.5" />
                              {ops.absentTodayCount} Absent
                            </span>
                          </div>
                        </div>

                        {ops.activeWorkforce === 0 ? (
                          <div className="py-6 text-center text-xs text-zinc-500 border border-dashed border-white/[0.08] rounded-lg">
                            Assign workers to a project in Workforce &amp; Roster to track daily
                            roll-call.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-2.5">
                              <div className="text-xs font-semibold text-emerald-400">
                                Present Today ({ops.presentTodayCount})
                              </div>
                              {ops.presentAssignments.length === 0 ? (
                                <p className="text-xs text-zinc-500">
                                  No shifts logged yet today.
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {ops.presentAssignments.slice(0, 5).map((a) => {
                                    const todayRec = scopedAttendance.find(
                                      (r) => r.workerId === a.workerId && r.dateKey === todayKey,
                                    );
                                    return (
                                      <div
                                        key={a.id}
                                        className="flex items-center justify-between gap-2 text-xs"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-medium text-white truncate">
                                            {a.workerName}
                                          </div>
                                          <div className="text-[11px] text-zinc-500 truncate">
                                            {a.trade}
                                          </div>
                                        </div>
                                        {todayRec && !todayRec.otpVerified && !todayRec.locked ? (
                                          <button
                                            type="button"
                                            onClick={() => handleGenerateOtp(todayRec)}
                                            className="px-2 py-1 rounded bg-red-600/20 hover:bg-red-600/30 text-red-300 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                                          >
                                            OTP Confirm
                                          </button>
                                        ) : (
                                          <StatusText status={todayRec?.status || 'Marked'} />
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-2.5">
                              <div className="text-xs font-semibold text-amber-400">
                                Absent / Not Yet Marked ({ops.absentTodayCount})
                              </div>
                              {ops.absentAssignments.length === 0 ? (
                                <div className="flex items-center gap-2 text-xs text-emerald-300">
                                  <CheckCircle2 className="w-4 h-4" />
                                  <span>100% of active crew accounted for today.</span>
                                </div>
                              ) : (
                                <div className="space-y-2">
                                  {ops.absentAssignments.slice(0, 5).map((a) => (
                                    <div
                                      key={a.id}
                                      className="flex items-center justify-between gap-2 text-xs"
                                    >
                                      <div className="min-w-0">
                                        <div className="font-medium text-white truncate">
                                          {a.workerName}
                                        </div>
                                        <div className="text-[11px] text-zinc-500 truncate">
                                          {a.projectName}
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={quickMarkingId === a.id}
                                        onClick={() => handleQuickMarkPresent(a)}
                                        className="px-2.5 py-1 rounded bg-white/10 hover:bg-red-600 text-white text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                      >
                                        {quickMarkingId === a.id ? 'Marking...' : 'Mark Present'}
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <AttendanceTrendChart
                        attendance={scopedAttendance}
                        title="Shift Attendance & OTP Verification Trend"
                        subtitle="Daily workforce shifts categorized by verification strength"
                      />
                    </div>

                    {/* Right 5 Columns: Workforce Distribution + Wage Settlement */}
                    <div className="xl:col-span-5 space-y-6">
                      <div className="space-y-2">
                        <div className="flex items-center justify-end gap-1">
                          <div className="inline-flex items-center gap-1 bg-[#111116] border border-white/10 rounded-lg p-0.5">
                            <button
                              type="button"
                              onClick={() => setDistMode('site')}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                                distMode === 'site'
                                  ? 'bg-red-600 text-white'
                                  : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              By Site
                            </button>
                            <button
                              type="button"
                              onClick={() => setDistMode('trade')}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                                distMode === 'trade'
                                  ? 'bg-red-600 text-white'
                                  : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              By Trade
                            </button>
                          </div>
                        </div>
                        <WorkforceDistributionChart
                          title={
                            distMode === 'site'
                              ? 'Workforce Distribution by Site'
                              : 'Workforce Distribution by Trade'
                          }
                          subtitle="Headcount and daily payroll run-rate across active assignments"
                          slices={workforceSlices}
                          emptyText="Assign workers to projects to visualize crew distribution."
                          onSelectSlice={
                            distMode === 'site'
                              ? (id) => setSelectedProjectId(id === selectedProjectId ? 'all' : id)
                              : undefined
                          }
                        />
                      </div>

                      <WageExpenditureSummary
                        attendance={scopedAttendance}
                        payments={scopedPayments}
                        title="Payroll Settlement Overview"
                      />
                    </div>
                  </div>

                  {/* Row 2: Assigned Projects + Active Assignments + Recent Transactions + Agnes Rail */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                    <div className="xl:col-span-7 space-y-6">
                      {/* Assigned Projects Strip */}
                      {scopedProjects.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {scopedProjects.map((p) => (
                            <div
                              key={p.id}
                              onClick={() =>
                                setSelectedProjectId(selectedProjectId === p.id ? 'all' : p.id)
                              }
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedProjectId(selectedProjectId === p.id ? 'all' : p.id);
                                }
                              }}
                              className={`p-5 rounded-2xl bb-glass-dark transition-all duration-200 hover:-translate-y-0.5 cursor-pointer space-y-3 ${
                                selectedProjectId === p.id
                                  ? 'border-[#2DD4BF]/60 shadow-[0_14px_38px_-18px_rgba(20,184,166,0.45)]'
                                  : 'hover:border-white/25'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                                    <span className="text-red-400 font-semibold">{p.siteCode}</span>
                                    {p.siteCode === 'CR-HTB-26' && (
                                      <>
                                        <span>·</span>
                                        <span className="text-amber-400">Sample Data</span>
                                      </>
                                    )}
                                  </div>
                                  <div className="font-display text-base font-bold text-white truncate mt-0.5">
                                    {p.name}
                                  </div>
                                </div>
                                <StatusText status={p.status} />
                              </div>
                              <div className="text-xs text-zinc-400 flex items-center gap-1.5 truncate">
                                <MapPin className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                <span className="truncate">{p.siteLocation}</span>
                              </div>
                              <div className="space-y-1">
                                <div className="flex justify-between text-[11px]">
                                  <span className="text-zinc-500">Site Progress</span>
                                  <span className="font-mono text-white tabular-nums">
                                    {p.progressPercent}%
                                  </span>
                                </div>
                                <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                                  <div
                                    style={{ width: `${p.progressPercent}%` }}
                                    className="h-full bg-gradient-to-r from-red-700 via-red-500 to-rose-400 rounded-full"
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Active Site Assignments Table */}
                      <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                        <div className="flex items-center justify-between">
                          <h3 className="font-display text-base font-bold text-white">
                            Active Site Assignments ({scopedAssignments.length})
                          </h3>
                          <button
                            type="button"
                            onClick={() => setTab('workforce')}
                            className="text-xs text-red-400 hover:text-red-300 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Manage Roster</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {scopedAssignments.length === 0 ? (
                          <p className="text-xs text-zinc-500">No active site assignments yet.</p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                              <thead className="text-xs text-zinc-500 border-b border-white/[0.08]">
                                <tr>
                                  <th className="pb-2 font-medium">Worker</th>
                                  <th className="pb-2 font-medium">Site &amp; Trade</th>
                                  <th className="pb-2 font-medium text-right">Daily Rate</th>
                                  <th className="pb-2 font-medium">Status</th>
                                  <th className="pb-2 font-medium text-right">Quick Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/[0.06]">
                                {scopedAssignments.slice(0, 6).map((a) => (
                                  <tr key={a.id} className="hover:bg-white/[0.02]">
                                    <td className="py-2.5 font-medium text-white">
                                      {a.workerName}
                                    </td>
                                    <td className="py-2.5 text-xs text-zinc-400">
                                      <div>{a.projectName}</div>
                                      <div className="text-zinc-500">{a.trade}</div>
                                    </td>
                                    <td className="py-2.5 text-right font-mono tabular-nums text-white">
                                      ₹{a.dailyWageInr.toLocaleString('en-IN')}
                                    </td>
                                    <td className="py-2.5">
                                      <StatusText
                                        status={a.workerAcknowledged ? 'Active' : 'Pending'}
                                      />
                                    </td>
                                    <td className="py-2.5 text-right">
                                      <button
                                        type="button"
                                        onClick={() => openPayForAssignment(a)}
                                        className="text-xs font-medium text-red-400 hover:text-red-300 cursor-pointer"
                                      >
                                        Pay Wage
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Recent Wage Transactions */}
                      <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <h3 className="font-display text-base font-bold text-white">
                              Recent Wage Transactions
                            </h3>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Pending wages: ₹{ops.pendingWages.toLocaleString('en-IN')}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setTab('payments')}
                            className="text-xs text-red-400 hover:text-red-300 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>Full Payment Ledger</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {scopedPayments.length === 0 ? (
                          <p className="text-xs text-zinc-500">
                            No Razorpay wage transactions initiated yet.
                          </p>
                        ) : (
                          <div className="divide-y divide-white/[0.06]">
                            {scopedPayments.slice(0, 5).map((p) => (
                              <div
                                key={p.id}
                                className="py-3 flex items-center justify-between gap-3 text-sm"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-white truncate">
                                    {p.workerName} · {p.projectName}
                                  </div>
                                  <div className="text-xs font-mono text-zinc-500 truncate">
                                    {p.transactionReference || p.internalPaymentId}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="font-mono font-bold text-white tabular-nums">
                                    ₹{p.amountInr.toLocaleString('en-IN')}
                                  </div>
                                  <StatusText status={p.status} />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right 5 Columns: Contextual Agnes Rail + Live Activity */}
                    <div className="xl:col-span-5 space-y-6">
                      <AgnesContextualPanel
                        role="contractor"
                        attendance={scopedAttendance}
                        workRecords={scopedWorkRecords}
                        payments={scopedPayments}
                        disputes={scopedDisputes}
                        assignments={scopedAssignments}
                        projects={scopedProjects}
                        agnesCases={agnesCases}
                        onNavigateTab={navigateFromPanel}
                        onOpenAgnesDrawer={() => setAgnesOpen(true)}
                      />

                      <SiteActivityTimeline
                        attendance={scopedAttendance}
                        workRecords={scopedWorkRecords}
                        payments={scopedPayments}
                        paymentEvents={paymentEvents}
                        disputes={scopedDisputes}
                        onNavigateTab={navigateFromPanel}
                      />
                    </div>
                  </div>

                  <OperationalIntelligencePanel
                    theme="dark"
                    anomalies={operationalAnomalies}
                    onInspectCategory={(cat) => {
                      if (cat === 'Payment Risk') setTab('payments');
                      else if (cat === 'Dispute Escalation') setTab('disputes');
                      else setTab('attendance');
                    }}
                    onAskAgnes={() => setAgnesOpen(true)}
                  />
                </motion.div>
              )}

              {/* TAB 2: WORKFORCE & ROSTER */}
              {tab === 'workforce' && (
                <motion.div
                  key="contractor-workforce"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-6"
                >
                  <div className="lg:col-span-5 space-y-6">
                    <form
                      onSubmit={handleAddWorker}
                      className="p-6 rounded-2xl bb-glass-dark space-y-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                          <Plus className="w-4 h-4 text-red-400" />
                          <span>Onboard Site Worker</span>
                        </h3>
                        <div className="flex items-center gap-1 bg-white/[0.04] border border-white/10 rounded-lg p-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setNewWorkerCategory('skilled');
                              if (newWorkerTrade.toLowerCase().includes('dihadi')) {
                                setNewWorkerTrade('Masonry & Plastering');
                              }
                              setNewWorkerWage('850');
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                              newWorkerCategory === 'skilled'
                                ? 'bg-red-600 text-white'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            Skilled
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNewWorkerCategory('profileless_dihadi');
                              setNewWorkerTrade('Daily-Wage Dihadi Helper (Zero-Profile)');
                              setNewWorkerWage('650');
                              hoverCtx?.setValidationReaction({
                                fieldId: 'contractor-dihadi-preset',
                                state: 'greeting',
                                message:
                                  'Profile-Less Dihadi mode active (₹650/day) — enter worker name and wage only; no resume or skills needed.',
                              });
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                              newWorkerCategory === 'profileless_dihadi'
                                ? 'bg-amber-500 text-zinc-950'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            Dihadi (Zero-Profile)
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        required
                        placeholder={
                          newWorkerCategory === 'profileless_dihadi'
                            ? 'Dihadi Worker Name (Zero-Profile Instant Entry)'
                            : 'Skilled Worker Full Name'
                        }
                        value={newWorkerName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewWorkerName(val);
                          const check = validateBoundedText(val, 'Worker name', 2, 100);
                          if (check.message) {
                            hoverCtx?.setValidationReaction({
                              fieldId: 'contractor-worker-name',
                              state: check.agnesState,
                              message: check.message,
                            });
                          } else {
                            hoverCtx?.clearValidationReaction('contractor-worker-name');
                          }
                        }}
                        onBlur={() => hoverCtx?.clearValidationReaction('contractor-worker-name')}
                        className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                      />
                      {newWorkerCategory === 'skilled' ? (
                        <>
                          <div className="grid grid-cols-3 gap-2">
                            <input
                              type="text"
                              required
                              placeholder="Primary Trade (e.g., Bar Bender, Mason)"
                              value={newWorkerTrade}
                              onChange={(e) => setNewWorkerTrade(e.target.value)}
                              className="col-span-2 bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                            />
                            <input
                              type="number"
                              min={0}
                              max={60}
                              placeholder="Yrs Exp"
                              value={newWorkerExpYears}
                              onChange={(e) => setNewWorkerExpYears(e.target.value)}
                              className="bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm font-mono tabular-nums text-white"
                            />
                          </div>
                          <input
                            type="text"
                            placeholder="Skills (comma-separated, e.g., Rebar Tying, Shuttering)"
                            value={newWorkerSkills}
                            onChange={(e) => setNewWorkerSkills(e.target.value)}
                            className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                          />
                        </>
                      ) : (
                        <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                          Zero-Profile Dihadi Mode: No CV, trade certificate, or skills list
                          required. Worker participates in the same OTP &amp; Builder wage-lock
                          ledger.
                        </div>
                      )}
                      <div className="space-y-1">
                        <input
                          type="number"
                          required
                          min={100}
                          max={50000}
                          placeholder="Daily Wage (INR)"
                          value={newWorkerWage}
                          onChange={(e) => {
                            const val = e.target.value;
                            setNewWorkerWage(val);
                            const check = validateDailyWageInr(val);
                            if (check.message) {
                              hoverCtx?.setValidationReaction({
                                fieldId: 'contractor-worker-wage',
                                state: check.agnesState,
                                message: check.message,
                              });
                            } else {
                              hoverCtx?.clearValidationReaction('contractor-worker-wage');
                            }
                          }}
                          onBlur={() => hoverCtx?.clearValidationReaction('contractor-worker-wage')}
                          className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm font-mono tabular-nums text-white"
                        />
                        {newWorkerWage.trim().length > 0 && (
                          <p
                            className={`text-[11px] ${
                              validateDailyWageInr(newWorkerWage).severity === 'error'
                                ? 'text-rose-400'
                                : validateDailyWageInr(newWorkerWage).severity === 'warning'
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {validateDailyWageInr(newWorkerWage).message}
                          </p>
                        )}
                      </div>
                      <button
                        type="submit"
                        className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                      >
                        Add Worker to Roster
                      </button>
                    </form>

                    <form
                      onSubmit={handleAssignWorkerToProject}
                      className="p-6 rounded-2xl bb-glass-dark space-y-4"
                    >
                      <h3 className="font-display text-base font-bold text-white">
                        Assign Worker to Project
                      </h3>
                      <select
                        required
                        value={assignProjectId}
                        onChange={(e) => {
                          const nextProj = e.target.value;
                          setAssignProjectId(nextProj);
                          const check = validateAssignmentConsistency({
                            projectId: nextProj,
                            workerId: assignWorkerId,
                            existingAssignments: assignments,
                          });
                          hoverCtx?.setValidationReaction({
                            fieldId: 'contractor-assign-check',
                            state: check.agnesState,
                            message: check.message,
                          });
                        }}
                        className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                      >
                        <option value="">Select Project</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.siteCode})
                          </option>
                        ))}
                      </select>
                      <select
                        required
                        value={assignWorkerId}
                        onChange={(e) => {
                          const nextWorker = e.target.value;
                          setAssignWorkerId(nextWorker);
                          const check = validateAssignmentConsistency({
                            projectId: assignProjectId,
                            workerId: nextWorker,
                            existingAssignments: assignments,
                          });
                          hoverCtx?.setValidationReaction({
                            fieldId: 'contractor-assign-check',
                            state: check.agnesState,
                            message: check.message,
                          });
                        }}
                        className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                      >
                        <option value="">Select Worker</option>
                        {workers.map((w) => (
                          <option key={w.id} value={w.userId}>
                            {w.displayName} — {w.trade} (₹{w.dailyWageInr}/day)
                          </option>
                        ))}
                      </select>
                      {assignProjectId && assignWorkerId && assignmentConsistencyCheck.message && (
                        <p
                          className={`text-[11px] ${
                            assignmentConsistencyCheck.valid ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {assignmentConsistencyCheck.message}
                        </p>
                      )}
                      <button
                        type="submit"
                        className="w-full py-2.5 bg-white/10 hover:bg-white/15 text-white text-sm font-semibold rounded-lg cursor-pointer"
                      >
                        Create Site Assignment
                      </button>
                    </form>
                  </div>

                  <div className="lg:col-span-7 p-6 rounded-2xl bb-glass-dark space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <h3 className="font-display text-base font-bold text-white">
                        Worker Roster &amp; Verification ({filteredWorkers.length})
                      </h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg bg-[#16161C] border border-white/10 p-0.5 text-[11px]">
                          {(
                            [
                              ['all', 'All Crew'],
                              ['skilled', 'Skilled'],
                              ['profileless_dihadi', 'Dihadi'],
                            ] as const
                          ).map(([value, label]) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() => setCrewCategoryFilter(value)}
                              className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                                crewCategoryFilter === value
                                  ? 'bg-red-600 text-white'
                                  : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            placeholder="Search roster..."
                            value={rosterSearch}
                            onChange={(e) => setRosterSearch(e.target.value)}
                            className="pl-8 pr-3 py-1.5 bg-[#16161C] border border-white/10 rounded-lg text-xs text-white"
                          />
                        </div>
                        <select
                          aria-label="Filter by verification status"
                          value={verFilter}
                          onChange={(e) => setVerFilter(e.target.value)}
                          className="py-1.5 px-2.5 bg-[#16161C] border border-white/10 rounded-lg text-xs text-white"
                        >
                          <option value="all">All Status</option>
                          <option value="Verified">Verified</option>
                          <option value="Under Review">Under Review</option>
                          <option value="Pending">Pending</option>
                          <option value="Rejected">Rejected</option>
                        </select>
                      </div>
                    </div>

                    {filteredWorkers.length === 0 ? (
                      <p className="text-sm text-zinc-500">No workers match the filter.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="text-xs text-zinc-500 border-b border-white/[0.08]">
                            <tr>
                              <th className="pb-2.5 font-medium">Worker</th>
                              <th className="pb-2.5 font-medium">Category &amp; Trade</th>
                              <th className="pb-2.5 font-medium text-right">Daily Wage</th>
                              <th className="pb-2.5 font-medium text-right">Verification</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {filteredWorkers.map((w) => {
                              const category = classifyWorkerCategory(w.trade, w.workerCategory);
                              return (
                                <tr key={w.id} className="hover:bg-white/[0.02]">
                                  <td className="py-3 font-medium text-white">
                                    <div>{w.displayName}</div>
                                    <div className="text-[11px] font-normal text-zinc-500 truncate max-w-[200px]">
                                      {w.workProfileSummary ||
                                        (w.isOpenForAssignment
                                          ? 'Available for site assignment'
                                          : 'Assigned to active site')}
                                    </div>
                                  </td>
                                  <td className="py-3 text-zinc-300">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`inline-block text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border ${
                                          category === 'profileless_dihadi'
                                            ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                            : 'bg-sky-500/15 border-sky-500/30 text-sky-300'
                                        }`}
                                      >
                                        {category === 'profileless_dihadi'
                                          ? 'Zero-Profile Dihadi'
                                          : `Skilled${w.experienceYears ? ` · ${w.experienceYears}y` : ''}`}
                                      </span>
                                      <span className="text-zinc-300">{w.trade}</span>
                                    </div>
                                    {category === 'skilled' && w.skills && w.skills.length > 0 && (
                                      <div className="mt-1 text-[11px] text-zinc-500 truncate max-w-[240px]">
                                        {w.skills.slice(0, 3).join(' · ')}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3 text-right font-mono tabular-nums text-zinc-200">
                                    ₹{w.dailyWageInr.toLocaleString('en-IN')}
                                  </td>
                                  <td className="py-3 text-right">
                                    <StatusText status={w.verificationStatus} />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}

              {/* TAB 3: ATTENDANCE, 6-DIGIT OTP & WORK RECORDS */}
              {tab === 'attendance' && (
                <motion.div
                  key="contractor-attendance"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="space-y-6"
                >
                  {/* Contractor Wage Accountability & Skilled/Dihadi Reconciliation Bar */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-xl bb-glass-dark border border-white/[0.08]">
                      <div className="text-[11px] text-zinc-400">Logged Crew Wages</div>
                      <div className="font-mono text-lg font-bold text-white tabular-nums">
                        ₹{wageReconciliation.totalLoggedInr.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        Skilled {wageReconciliation.skilledShiftsCount} · Dihadi{' '}
                        {wageReconciliation.dihadiShiftsCount} shifts
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/25">
                      <div className="text-[11px] text-emerald-300">Builder Wage-Locked</div>
                      <div className="font-mono text-lg font-bold text-emerald-300 tabular-nums">
                        ₹{wageReconciliation.lockedWagesInr.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-emerald-400/80">
                        {wageReconciliation.lockedShiftCount} verified shift
                        {wageReconciliation.lockedShiftCount === 1 ? '' : 's'}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-amber-500/[0.08] border border-amber-500/25">
                      <div className="text-[11px] text-amber-300">Pending Lock</div>
                      <div className="font-mono text-lg font-bold text-amber-300 tabular-nums">
                        ₹{wageReconciliation.unlockedPendingInr.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-amber-400/80">
                        {wageReconciliation.unlockedShiftCount} awaiting Builder review
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bb-glass-dark border border-white/[0.08]">
                      <div className="text-[11px] text-zinc-400">Net Payable Balance</div>
                      <div className="font-mono text-lg font-bold text-white tabular-nums">
                        ₹{wageReconciliation.netUnpaidBalanceInr.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        Paid ₹{wageReconciliation.paidOutInr.toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <form
                      onSubmit={handleRecordAttendance}
                      className="p-6 rounded-2xl bb-glass-dark space-y-4"
                    >
                      <h3 className="font-display text-base font-bold text-white">
                        Record Daily Shift Attendance
                      </h3>
                      <select
                        required
                        value={attAssignmentId}
                        onChange={(e) => setAttAssignmentId(e.target.value)}
                        className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                      >
                        <option value="">Select Worker Assignment</option>
                        {assignments.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.workerName} · {a.projectName} (₹{a.dailyWageInr}/day)
                          </option>
                        ))}
                      </select>
                      <div className="space-y-1">
                        <select
                          value={attShiftType}
                          onChange={(e) => {
                            const nextShift = e.target.value as 'Full Day' | 'Half Day' | 'Overtime';
                            setAttShiftType(nextShift);
                            const check = validateShiftDateKey(todayKey, nextShift, todayKey);
                            hoverCtx?.setValidationReaction({
                              fieldId: 'contractor-shift-type',
                              state: check.agnesState,
                              message: check.message,
                            });
                          }}
                          onBlur={() => hoverCtx?.clearValidationReaction('contractor-shift-type')}
                          className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                        >
                          <option value="Full Day">Full Day · Morning/Day Shift (1.0x)</option>
                          <option value="Half Day">Half Day · Partial Shift (0.5x)</option>
                          <option value="Overtime">Overtime · Extended/Night Shift (1.5x)</option>
                        </select>
                        {attShiftType === 'Overtime' && (
                          <p className="text-[11px] text-amber-300">
                            {validateShiftDateKey(todayKey, attShiftType, todayKey).message}
                          </p>
                        )}
                      </div>
                      {selectedAttAssignment && (
                        <div className="p-3 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-between text-xs">
                          <span className="text-zinc-400">
                            Calculated Shift Wage ({attShiftType})
                          </span>
                          <span className="font-mono font-bold text-emerald-300 tabular-nums">
                            ₹
                            {computeShiftWageInr(
                              selectedAttAssignment.dailyWageInr,
                              attShiftType,
                            ).toLocaleString('en-IN')}
                          </span>
                        </div>
                      )}
                      <button
                        type="submit"
                        className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                      >
                        Record Attendance ({todayKey})
                      </button>
                    </form>

                    <form
                      onSubmit={handleSubmitWorkRecord}
                      className="p-6 rounded-2xl bb-glass-dark space-y-4"
                    >
                      <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                        <FileCheck2 className="w-4 h-4 text-red-400" />
                        <span>Submit Work-Completion Record</span>
                      </h3>
                      <select
                        required
                        value={workAssignmentId}
                        onChange={(e) => setWorkAssignmentId(e.target.value)}
                        className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                      >
                        <option value="">Select Assignment</option>
                        {assignments.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.workerName} · {a.projectName}
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <input
                          type="text"
                          required
                          placeholder="Task Title"
                          value={workTaskTitle}
                          onChange={(e) => setWorkTaskTitle(e.target.value)}
                          className="sm:col-span-2 bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                        />
                        <input
                          type="number"
                          required
                          min={0}
                          placeholder="Wage ₹"
                          value={workAgreedWage}
                          onChange={(e) => setWorkAgreedWage(e.target.value)}
                          className="bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm font-mono tabular-nums text-white"
                        />
                      </div>
                      <textarea
                        required
                        rows={2}
                        placeholder="Work completed details & measurements..."
                        value={workSummary}
                        onChange={(e) => setWorkSummary(e.target.value)}
                        className="w-full bg-[#16161C] border border-white/10 rounded-lg p-3 text-sm text-white"
                      />
                      <button
                        type="submit"
                        className="w-full py-2.5 bg-white/10 hover:bg-white/15 text-white text-sm font-semibold rounded-lg"
                      >
                        Submit Work Log for Builder Review
                      </button>
                    </form>
                  </div>

                  {activeOtp && (
                    <div className="p-5 rounded-2xl bb-glass-dark-crimson flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-xs font-medium text-red-400">
                          Attendance OTP Dispatched via SMS · {activeOtp.workerName}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-200">
                          <span>
                            Sent to:{' '}
                            <strong className="font-mono text-white">
                              {activeOtp.maskedDestination}
                            </strong>
                          </span>
                          <span className="font-mono text-zinc-300">Ref: {activeOtp.otpId}</span>
                          <span className="text-zinc-300">
                            Expires:{' '}
                            {new Date(activeOtp.expiresAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">
                          For wage accountability, OTP codes are never displayed to contractors.
                          The assigned worker must confirm this code on their own account.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveOtp(null)}
                        className="px-3.5 py-2 bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-display text-base font-bold text-white">
                          Site Attendance Ledger ({filteredAttendance.length})
                        </h3>
                        <p className="text-xs text-zinc-500">
                          Verified historical shifts are locked against contractor edits.
                          {configStatus && !configStatus.smsProviderConfigured
                            ? ' Configure TWILIO_* server credentials to dispatch attendance SMS OTPs.'
                            : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="tel"
                          value={otpRecipientPhone}
                          onChange={(e) => setOtpRecipientPhone(e.target.value)}
                          placeholder="Worker mobile (+91...) for SMS OTP"
                          aria-label="Worker mobile number for SMS OTP dispatch"
                          className="w-60 bg-[#07070B] border border-white/10 rounded-lg px-3 py-1.5 text-xs font-mono text-white placeholder:text-zinc-500"
                        />
                        <div className="flex items-center gap-1 bg-[#07070B] border border-white/10 rounded-lg p-1 overflow-x-auto">
                        {['all', 'Marked', 'OTP Confirmed', 'Verified', 'Flagged'].map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setAttStatusFilter(st)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                              attStatusFilter === st
                                ? 'bg-red-600 text-white'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            {st === 'all' ? 'All' : st}
                          </button>
                        ))}
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="text-xs text-zinc-500 border-b border-white/[0.08]">
                          <tr>
                            <th className="pb-2.5 font-medium">Date</th>
                            <th className="pb-2.5 font-medium">Worker &amp; Site</th>
                            <th className="pb-2.5 font-medium">Shift</th>
                            <th className="pb-2.5 font-medium text-right">Earned</th>
                            <th className="pb-2.5 font-medium">Status</th>
                            <th className="pb-2.5 font-medium text-right">OTP Confirmation</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {filteredAttendance.map((rec) => (
                            <tr key={rec.id} className="hover:bg-white/[0.02]">
                              <td className="py-3 font-mono text-xs text-zinc-300">
                                {rec.dateKey}
                              </td>
                              <td className="py-3">
                                <div className="font-medium text-white">{rec.workerName}</div>
                                <div className="text-xs text-zinc-500">{rec.projectName}</div>
                              </td>
                              <td className="py-3 text-zinc-400">{rec.shiftType}</td>
                              <td className="py-3 text-right font-mono tabular-nums text-white">
                                ₹{rec.wageEarnedInr.toLocaleString('en-IN')}
                              </td>
                              <td className="py-3">
                                <StatusText status={rec.status} />
                              </td>
                              <td className="py-3 text-right">
                                {rec.locked || rec.status === 'Verified' ? (
                                  <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
                                    <Lock className="w-3 h-3" /> Locked
                                  </span>
                                ) : rec.otpVerified ? (
                                  <span className="font-mono text-xs text-red-400">
                                    OTP Verified
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={dispatchingOtpId === rec.id}
                                    onClick={() => handleGenerateOtp(rec)}
                                    className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400 hover:text-red-300 disabled:opacity-50 cursor-pointer"
                                  >
                                    <KeyRound className="w-3.5 h-3.5" />
                                    <span>
                                      {dispatchingOtpId === rec.id
                                        ? 'Sending SMS...'
                                        : 'Send Worker SMS OTP'}
                                    </span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* TAB 4: RAZORPAY WAGE PAYMENTS */}
              {tab === 'payments' && (
                <motion.div
                  key="contractor-payments"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="space-y-6"
                >
                  <div className="p-5 rounded-2xl bb-glass-dark flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-white">
                        Razorpay Payment Gateway &amp; Route Architecture
                      </div>
                      <p className="text-xs text-zinc-400 max-w-3xl leading-relaxed">
                        {routeInfo?.distinctionNote ||
                          'Orders, HMAC-SHA256 signature verification, and webhook reconciliation run exclusively on the backend server. Transactions are never marked Successful from frontend callbacks alone.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs shrink-0">
                      <StatusText
                        status={configStatus?.razorpayConfigured ? 'Active' : 'Pending'}
                      />
                      <span className="text-zinc-500">
                        Gateway: {configStatus?.razorpayMode || 'unconfigured'} · Route:{' '}
                        {configStatus?.razorpayRouteEnabled ? 'Enabled' : 'Onboarding Required'}
                      </span>
                    </div>
                  </div>

                  {!configStatus?.razorpayConfigured && (
                    <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
                      <strong>Setup Required for Live/Test Razorpay Checkout:</strong> Configure{' '}
                      <code className="font-mono">RAZORPAY_KEY_ID</code>,{' '}
                      <code className="font-mono">RAZORPAY_KEY_SECRET</code>, and{' '}
                      <code className="font-mono">RAZORPAY_WEBHOOK_SECRET</code> in server
                      environment secrets. Until configured, initiating a payout logs a Pending
                      internal ledger record and blocks checkout without fabricating a successful
                      payment.
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-5 space-y-6">
                      <form
                        onSubmit={handleInitiateRazorpayPayment}
                        className="p-6 rounded-2xl bb-glass-dark space-y-4"
                      >
                        <h3 className="font-display text-base font-bold text-white">
                          Initiate Worker Wage Payment
                        </h3>
                        <div className="space-y-1.5">
                          <label className="block text-xs text-zinc-400">
                            Select Worker &amp; Project
                          </label>
                          <select
                            required
                            value={payAssignmentId}
                            onChange={(e) => {
                              setPayAssignmentId(e.target.value);
                              const found = assignments.find((a) => a.id === e.target.value);
                              if (found) setPayAmount(String(found.dailyWageInr));
                            }}
                            className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                          >
                            <option value="">Choose Assignment</option>
                            {assignments.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.workerName} — {a.projectName}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs text-zinc-400">Wage Amount (INR ₹)</label>
                          <input
                            type="number"
                            required
                            min={1}
                            max={500000}
                            value={payAmount}
                            onChange={(e) => setPayAmount(e.target.value)}
                            className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 font-mono text-base tabular-nums text-white"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={payBusy}
                          className="w-full py-3 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          {payBusy ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Creating Razorpay Order...</span>
                            </>
                          ) : (
                            <>
                              <CreditCard className="w-4 h-4" />
                              <span>Pay Wage via Razorpay</span>
                            </>
                          )}
                        </button>
                      </form>

                      <WageExpenditureSummary
                        attendance={scopedAttendance}
                        payments={scopedPayments}
                        title="Payroll Settlement Breakdown"
                      />
                    </div>

                    <div className="lg:col-span-7 space-y-6">
                      <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                        <h3 className="font-display text-base font-bold text-white">
                          Immutable Wage Payment Ledger ({scopedPayments.length})
                        </h3>
                        {scopedPayments.length === 0 ? (
                          <p className="text-sm text-zinc-500">No payments created yet.</p>
                        ) : (
                          <div className="divide-y divide-white/[0.06]">
                            {scopedPayments.map((p) => (
                              <div
                                key={p.id}
                                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <div className="space-y-0.5">
                                  <div className="text-sm font-medium text-white">
                                    {p.workerName} · {p.projectName}
                                  </div>
                                  <div className="text-xs font-mono text-zinc-500">
                                    ID: {p.internalPaymentId}
                                    {p.razorpayOrderId ? ` · Order: ${p.razorpayOrderId}` : ''}
                                  </div>
                                </div>
                                <div className="sm:text-right space-y-0.5">
                                  <div className="font-mono font-bold text-white tabular-nums">
                                    ₹{p.amountInr.toLocaleString('en-IN')}
                                  </div>
                                  <StatusText status={p.status} />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="p-6 rounded-2xl bb-glass-dark space-y-3">
                        <h3 className="font-display text-sm font-bold text-white">
                          Append-Only Payment Audit Events
                        </h3>
                        {paymentEvents.length === 0 ? (
                          <p className="text-xs text-zinc-500">No audit events recorded yet.</p>
                        ) : (
                          <div className="space-y-2">
                            {paymentEvents.slice(0, 8).map((ev) => (
                              <div
                                key={ev.id}
                                className="text-xs p-3 rounded-lg bg-[#0B0B0F] border border-white/[0.06] flex items-start justify-between gap-3"
                              >
                                <div>
                                  <div className="font-mono text-zinc-300">{ev.eventType}</div>
                                  <div className="text-zinc-500 mt-0.5">{ev.details}</div>
                                </div>
                                <StatusText status={ev.statusAfter} />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* TAB 5: DISPUTES */}
              {tab === 'disputes' && (
                <motion.div
                  key="contractor-disputes"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="p-6 rounded-2xl bb-glass-dark space-y-4"
                >
                  <h3 className="font-display text-lg font-bold text-white">
                    Workforce Disputes &amp; Agnes Mediation ({scopedDisputes.length})
                  </h3>
                  {scopedDisputes.length === 0 ? (
                    <p className="text-sm text-zinc-400">No open or historical disputes.</p>
                  ) : (
                    <div className="space-y-4">
                      {scopedDisputes.map((d) => (
                        <div
                          key={d.id}
                          className="p-5 rounded-xl bg-black/30 border border-white/[0.09] space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold text-white">{d.title}</div>
                              <div className="text-xs text-zinc-400">
                                Raised by {d.raisedByName} · {d.category} · ₹
                                {d.disputedAmountInr.toLocaleString('en-IN')}
                              </div>
                            </div>
                            <StatusText status={d.status} />
                          </div>
                          <p className="text-sm text-zinc-300">{d.description}</p>
                          {d.agnesSummary && (
                            <div className="p-3.5 rounded-lg bg-[#15151C] border border-white/10 text-xs space-y-1">
                              <div className="font-semibold text-red-400">
                                Agnes Neutral Mediation Summary
                              </div>
                              <p className="text-zinc-300">{d.agnesSummary}</p>
                              <p className="text-zinc-400">
                                Recommendation: {d.agnesRecommendation}
                              </p>
                            </div>
                          )}
                          {d.status !== 'Resolved' && (
                            <div className="flex flex-col sm:flex-row gap-2 pt-1">
                              <input
                                type="text"
                                placeholder="Submit factual response for Agnes mediation..."
                                value={responseMap[d.id] || ''}
                                onChange={(e) =>
                                  setResponseMap((prev) => ({ ...prev, [d.id]: e.target.value }))
                                }
                                className="flex-1 bg-[#16161C] border border-white/10 rounded-lg px-3 py-2 text-xs text-white"
                              />
                              <button
                                type="button"
                                onClick={() => handleRespondAndMediateDispute(d)}
                                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer"
                              >
                                Respond &amp; Run Agnes Mediation
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </motion.div>
              )}

              {/* TAB 6: MESSAGES */}
              {tab === 'messages' && (
                <motion.div
                  key="contractor-messages"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-6"
                >
                  <form
                    onSubmit={handleSendMessage}
                    className="lg:col-span-5 p-6 rounded-2xl bb-glass-dark space-y-4 h-fit"
                  >
                    <h3 className="font-display text-base font-bold text-white">
                      Message Project Builder
                    </h3>
                    <select
                      required
                      value={msgProjectId}
                      onChange={(e) => setMsgProjectId(e.target.value)}
                      className="w-full bb-glass-dark-input rounded-lg px-3 py-2.5 text-sm"
                    >
                      <option value="">Select Project</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.builderName})
                        </option>
                      ))}
                    </select>
                    <textarea
                      required
                      rows={3}
                      placeholder="Site update, material request, or wage clearance note..."
                      value={msgBody}
                      onChange={(e) => setMsgBody(e.target.value)}
                      className="w-full bb-glass-dark-input rounded-lg p-3 text-sm"
                    />
                    <button
                      type="submit"
                      className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      Send Message
                    </button>
                  </form>

                  <div className="lg:col-span-7 p-6 rounded-2xl bb-glass-dark space-y-4">
                    <h3 className="font-display text-base font-bold text-white">
                      Site Communication Log
                    </h3>
                    {messages.length === 0 ? (
                      <p className="text-sm text-zinc-400">No messages yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {messages.map((m) => (
                          <div
                            key={m.id}
                            className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-1"
                          >
                            <div className="text-xs text-zinc-400">
                              <strong className="text-white">{m.senderName}</strong> ({m.senderRole})
                              → {m.recipientName}
                            </div>
                            <p className="text-sm text-zinc-200">{m.body}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}

              {/* TAB 7: FEEDBACK INTELLIGENCE & RATING-DRIVEN MASCOT MOOD */}
              {tab === 'feedback' && (
                <motion.div
                  key="contractor-feedback"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                >
                  <FeedbackDashboardPanel
                    uid={uid}
                    authorName={account?.displayName || 'Contractor'}
                    authorRole="contractor"
                    authorPersona="contractor"
                    projects={projects}
                    entries={feedbackEntries}
                    onSubmitted={loadData}
                    theme="dark"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </main>
      </div>

      {!agnesOpen && (
        <AgnesFloatingCompanion
          state={agnesSystemState}
          theme="dark"
          role="contractor"
          activeSection={tab}
          greetingText="Need quick guidance on 6-digit Attendance OTPs, crew onboarding, or Razorpay wage payouts?"
          alertText={
            ops.openDisputes > 0
              ? `${ops.openDisputes} open crew dispute(s) need review.`
              : null
          }
          onOpen={() => setAgnesOpen(true)}
          bottomOffsetClass="bottom-5"
        />
      )}

      <AgnesDrawer
        open={agnesOpen}
        onClose={() => setAgnesOpen(false)}
        role="contractor"
        uid={uid}
        userName={account?.displayName || 'Contractor'}
        contextSummary={{
          projectsCount: scopedProjects.length,
          workersCount: workers.length,
          activeWorkforce: ops.activeWorkforce,
          presentToday: ops.presentTodayCount,
          absentToday: ops.absentTodayCount,
          pendingConfirmations: ops.pendingWorkConfirmations,
          attendanceRecords: scopedAttendance.slice(0, 10),
          payments: scopedPayments.slice(0, 10),
          disputes: scopedDisputes.slice(0, 5),
        }}
        systemState={agnesSystemState}
        onAuditSaved={() => void loadData()}
      />
    </div>
  );
}
