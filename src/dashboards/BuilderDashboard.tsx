import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Filter,
  Flag,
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
  ShieldAlert,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  batchVerifyAndLockAttendance,
  bootstrapConnectedSiteWorkspace,
  builderFlagPaymentUnderReview,
  builderReviewAttendance,
  builderReviewWorkRecord,
  createManagedContractor,
  createProject,
  listAgnesAuditLogs,
  listAgnesCasesForRole,
  listAssignmentsForRole,
  listAttendanceForRole,
  listContractorsForBuilder,
  listDisputesForRole,
  listFeedbackEntriesForUser,
  listMessagesForUser,
  listNotificationsForUser,
  listPaymentEventsForRole,
  listPaymentsForRole,
  listProjectsForRole,
  listWorkRecordsForRole,
  markNotificationRead,
  sendMessageRecord,
  updateDisputeMediation,
  updateProjectMeta,
} from '../services/firestoreService';
import { runAgnesMediationApi } from '../services/apiClient';
import { AgnesDrawer } from '../components/AgnesDrawer';
import { AdminCashAuditPanel } from '../components/AdminCashAuditPanel';
import { BuilderCashPaymentPanel } from '../components/BuilderCashPaymentPanel';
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
import { computeWageReconciliation } from '../utils/wageLedger';
import {
  validateBoundedText,
  validateProjectBudgetInr,
  validateSiteCode,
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
  AgnesAuditLogRecord,
  AgnesCaseRecord,
  AttendanceRecord,
  ContractorProfile,
  DisputeRecord,
  FeedbackEntryRecord,
  MessageRecord,
  NotificationRecord,
  PaymentEvent,
  PaymentRecord,
  ProjectRecord,
  SiteAssignment,
  WorkRecord,
} from '../types';

type BuilderTab =
  | 'overview'
  | 'projects'
  | 'audit'
  | 'payments'
  | 'cash_admin'
  | 'disputes'
  | 'messages'
  | 'feedback';

export function BuilderDashboard() {
  const {
    firebaseUser,
    activeUid,
    isAdmin,
    account,
    privatePii,
    canSwitchDemoPersonas,
    activeDemoPersona,
    setDemoPersona,
    logout,
  } = useAuth();
  const hoverCtx = useAgnesHoverContext();
  const { era } = useVisualEra();
  const [tab, setTab] = useState<BuilderTab>('overview');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [inspectProjectId, setInspectProjectId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [agnesOpen, setAgnesOpen] = useState(false);
  const [createModal, setCreateModal] = useState<'project' | 'contractor' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [auditStatusFilter, setAuditStatusFilter] = useState<string>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<string>('all');

  // Real Firestore collections
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [contractors, setContractors] = useState<ContractorProfile[]>([]);
  const [assignments, setAssignments] = useState<SiteAssignment[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [workRecords, setWorkRecords] = useState<WorkRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentEvents, setPaymentEvents] = useState<PaymentEvent[]>([]);
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [agnesCases, setAgnesCases] = useState<AgnesCaseRecord[]>([]);
  const [agnesLogs, setAgnesLogs] = useState<AgnesAuditLogRecord[]>([]);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [feedbackEntries, setFeedbackEntries] = useState<FeedbackEntryRecord[]>([]);
  const [batchLocking, setBatchLocking] = useState(false);
  const [simulatedFaceEvents, setSimulatedFaceEvents] = useState<SimulatedFaceVerificationEvent[]>(
    () => buildInitialSimulatedFaceEvents(),
  );

  // New Project form
  const [projName, setProjName] = useState('');
  const [projLocation, setProjLocation] = useState('');
  const [projCode, setProjCode] = useState('');
  const [projBudget, setProjBudget] = useState('25000000');

  // New Contractor association form
  const [ctrName, setCtrName] = useState('');
  const [ctrFirm, setCtrFirm] = useState('');
  const [ctrSpec, setCtrSpec] = useState('Civil & RCC Structure');
  const [linkProjectId, setLinkProjectId] = useState('');

  // Messaging
  const [msgProjectId, setMsgProjectId] = useState('');
  const [msgRecipientId, setMsgRecipientId] = useState('');
  const [msgBody, setMsgBody] = useState('');

  const uid = firebaseUser?.uid || '';

  const loadData = useCallback(async () => {
    if (!uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [proj, ctrs, asgn, att, wrk, pay, pevt, disp, cases, logs, msgs, fbks, notifs] =
        await Promise.all([
          listProjectsForRole(uid, 'builder'),
          listContractorsForBuilder(uid),
          listAssignmentsForRole(uid, 'builder'),
          listAttendanceForRole(uid, 'builder'),
          listWorkRecordsForRole(uid, 'builder'),
          listPaymentsForRole(uid, 'builder'),
          listPaymentEventsForRole(uid, 'builder'),
          listDisputesForRole(uid, 'builder'),
          listAgnesCasesForRole(uid, 'builder'),
          listAgnesAuditLogs(uid),
          listMessagesForUser(uid),
          listFeedbackEntriesForUser(uid).catch(() => []),
          listNotificationsForUser(uid).catch(() => []),
        ]);
      setProjects(proj);
      setContractors(ctrs);
      setAssignments(asgn);
      setAttendance(att);
      setWorkRecords(wrk);
      setPayments(pay);
      setPaymentEvents(pevt);
      setDisputes(disp);
      setAgnesCases(cases);
      setAgnesLogs(logs);
      setMessages(msgs);
      setFeedbackEntries(fbks);
      setNotifications(notifs);
      if (proj[0] && !linkProjectId) setLinkProjectId(proj[0].id);
      if (proj[0] && !msgProjectId) setMsgProjectId(proj[0].id);
      if (ctrs[0] && !msgRecipientId) setMsgRecipientId(ctrs[0].userId);
    } finally {
      setLoading(false);
    }
  }, [uid, linkProjectId, msgProjectId, msgRecipientId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Scoped datasets (respecting active project drill-down or global site filter)
  const effectiveProjectFilter = inspectProjectId || (selectedProjectId !== 'all' ? selectedProjectId : null);

  const scopedProjects = useMemo(
    () =>
      effectiveProjectFilter
        ? projects.filter((p) => p.id === effectiveProjectFilter)
        : projects,
    [projects, effectiveProjectFilter],
  );
  const scopedAssignments = useMemo(
    () =>
      effectiveProjectFilter
        ? assignments.filter((a) => a.projectId === effectiveProjectFilter)
        : assignments,
    [assignments, effectiveProjectFilter],
  );
  const scopedAttendance = useMemo(
    () =>
      effectiveProjectFilter
        ? attendance.filter((a) => a.projectId === effectiveProjectFilter)
        : attendance,
    [attendance, effectiveProjectFilter],
  );
  const scopedWorkRecords = useMemo(
    () =>
      effectiveProjectFilter
        ? workRecords.filter((w) => w.projectId === effectiveProjectFilter)
        : workRecords,
    [workRecords, effectiveProjectFilter],
  );
  const scopedPayments = useMemo(
    () =>
      effectiveProjectFilter
        ? payments.filter((p) => p.projectId === effectiveProjectFilter)
        : payments,
    [payments, effectiveProjectFilter],
  );
  const scopedDisputes = useMemo(
    () =>
      effectiveProjectFilter
        ? disputes.filter((d) => d.projectId === effectiveProjectFilter)
        : disputes,
    [disputes, effectiveProjectFilter],
  );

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

  const unlockableShiftIds = useMemo(
    () =>
      scopedAttendance
        .filter((a) => !a.locked && a.status !== 'Verified' && a.status !== 'Flagged')
        .map((a) => a.id),
    [scopedAttendance],
  );

  const handleBatchLockPendingShifts = async () => {
    if (unlockableShiftIds.length === 0) return;
    setBatchLocking(true);
    setFeedback(null);
    try {
      const count = await batchVerifyAndLockAttendance(unlockableShiftIds);
      setFeedback({
        type: 'ok',
        text: `Verified and permanently wage-locked ${count} pending shift${count === 1 ? '' : 's'} in Firestore.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Batch wage lock failed.',
      });
    } finally {
      setBatchLocking(false);
    }
  };

  const inspectedProject = useMemo(
    () => (inspectProjectId ? projects.find((p) => p.id === inspectProjectId) || null : null),
    [inspectProjectId, projects],
  );

  // Command KPIs
  const kpis = useMemo(() => {
    const activeProjects = scopedProjects.filter((p) => p.status === 'Active').length;
    const contractorIdSet = new Set(scopedProjects.flatMap((p) => p.contractorIds));
    const activeContractors = Math.max(
      contractorIdSet.size,
      effectiveProjectFilter ? contractorIdSet.size : contractors.length,
    );
    const workerIdSet = new Set([
      ...scopedAssignments.map((a) => a.workerId),
      ...scopedProjects.flatMap((p) => p.workerIds),
    ]);
    const totalAssignedWorkforce = workerIdSet.size;
    const pendingWorkApprovals = scopedWorkRecords.filter(
      (w) => w.builderReviewStatus === 'Pending',
    ).length;
    const unverifiedAttendance = scopedAttendance.filter(
      (a) => !a.locked && a.status !== 'Verified',
    ).length;
    const pendingApprovals = pendingWorkApprovals + unverifiedAttendance;
    const verifiedWageExpenditure = scopedPayments
      .filter((p) => p.status === 'Successful')
      .reduce((s, p) => s + p.amountInr, 0);
    const accruedWages = scopedAttendance.reduce((s, a) => s + a.wageEarnedInr, 0);
    const openDisputes = scopedDisputes.filter((d) => d.status !== 'Resolved').length;
    const totalBudget = scopedProjects.reduce((s, p) => s + (p.budgetInr || 0), 0);

    return {
      activeProjects,
      activeContractors,
      totalAssignedWorkforce,
      pendingApprovals,
      pendingWorkApprovals,
      unverifiedAttendance,
      verifiedWageExpenditure,
      accruedWages,
      openDisputes,
      totalBudget,
    };
  }, [
    scopedProjects,
    contractors,
    scopedAssignments,
    scopedWorkRecords,
    scopedAttendance,
    scopedPayments,
    scopedDisputes,
    effectiveProjectFilter,
  ]);

  const feedbackAnalytics = useMemo(
    () => computeFeedbackAnalytics(feedbackEntries),
    [feedbackEntries],
  );

  const agnesSystemState = useMemo(
    () =>
      deriveAgnesSystemState({
        role: 'builder',
        feedbackType: feedback?.type ?? null,
        openDisputesCount: kpis.openDisputes,
        anomalousPaymentsCount: scopedPayments.filter(
          (p) => p.status === 'Failed' || p.status === 'Under Review',
        ).length,
        flaggedAttendanceCount: scopedAttendance.filter((a) => a.status === 'Flagged').length,
        unverifiedShiftsCount: kpis.unverifiedAttendance,
        pendingWorkApprovalsCount: kpis.pendingWorkApprovals,
        averageFeedbackRating:
          feedbackAnalytics.totalCount > 0 ? feedbackAnalytics.averageRating : null,
        lowFeedbackCount: feedbackAnalytics.lowRatingCount,
      }),
    [feedback, kpis, scopedPayments, scopedAttendance, feedbackAnalytics],
  );

  // Site-wise workforce distribution slices
  const workforceBySite = useMemo<WorkforceSlice[]>(() => {
    return projects.map((proj) => {
      const projAsgn = assignments.filter((a) => a.projectId === proj.id);
      const uniqueWorkers = new Set([
        ...projAsgn.map((a) => a.workerId),
        ...proj.workerIds,
      ]);
      const dailyRunRate = projAsgn.reduce((sum, a) => sum + (a.dailyWageInr || 0), 0);
      return {
        id: proj.id,
        label: proj.name,
        sublabel: `${proj.siteCode} · ${proj.siteLocation}`,
        count: uniqueWorkers.size,
        dailyRunRateInr: dailyRunRate,
      };
    });
  }, [projects, assignments]);

  // Pending approvals queue for Overview
  const pendingWorkQueue = useMemo(
    () => scopedWorkRecords.filter((w) => w.builderReviewStatus === 'Pending'),
    [scopedWorkRecords],
  );
  const pendingAttendanceQueue = useMemo(
    () => scopedAttendance.filter((a) => !a.locked && a.status !== 'Verified'),
    [scopedAttendance],
  );

  // Filtered tables
  const filteredAttendance = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedAttendance.filter((rec) => {
      if (auditStatusFilter !== 'all' && rec.status !== auditStatusFilter) return false;
      if (!q) return true;
      return (
        rec.workerName.toLowerCase().includes(q) ||
        rec.projectName.toLowerCase().includes(q) ||
        rec.dateKey.includes(q)
      );
    });
  }, [scopedAttendance, auditStatusFilter, searchQuery]);

  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedPayments.filter((p) => {
      if (paymentStatusFilter !== 'all' && p.status !== paymentStatusFilter) return false;
      if (!q) return true;
      return (
        p.workerName.toLowerCase().includes(q) ||
        p.contractorName.toLowerCase().includes(q) ||
        p.internalPaymentId.toLowerCase().includes(q) ||
        p.projectName.toLowerCase().includes(q)
      );
    });
  }, [scopedPayments, paymentStatusFilter, searchQuery]);

  // Handlers
  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await createProject({
        builderId: uid,
        builderName: account?.displayName || 'Builder',
        name: projName,
        siteLocation: projLocation,
        siteCode: projCode || `SITE-${Date.now().toString().slice(-4)}`,
        budgetInr: Number(projBudget) || 10000000,
      });
      setProjName('');
      setProjLocation('');
      setProjCode('');
      setCreateModal(null);
      setFeedback({ type: 'ok', text: 'Construction project created in Firestore.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to create project.',
      });
    }
  };

  const handleCreateAndLinkContractor = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const ctrId = await createManagedContractor({
        builderId: uid,
        displayName: ctrName,
        firmName: ctrFirm,
        specialization: ctrSpec,
      });
      const targetProj = projects.find((p) => p.id === (linkProjectId || inspectProjectId));
      if (targetProj) {
        await updateProjectMeta(targetProj.id, {
          contractorIds: [...new Set([...targetProj.contractorIds, ctrId])].slice(0, 25),
        });
      }
      setCtrName('');
      setCtrFirm('');
      setCreateModal(null);
      setFeedback({ type: 'ok', text: 'Contractor registered and associated with site.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to add contractor.',
      });
    }
  };

  const handleVerifyAttendance = async (attId: string, decision: 'Verified' | 'Flagged') => {
    setFeedback(null);
    try {
      await builderReviewAttendance(attId, decision, uid);
      setFeedback({
        type: 'ok',
        text:
          decision === 'Verified'
            ? 'Attendance verified and locked against contractor modification.'
            : 'Attendance flagged for discrepancy review.',
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action failed.' });
    }
  };

  const handleReviewWork = async (workId: string, decision: 'Approved' | 'Flagged') => {
    setFeedback(null);
    try {
      await builderReviewWorkRecord(
        workId,
        decision,
        decision === 'Flagged' ? 'Builder requested supporting work proof verification.' : '',
      );
      setFeedback({ type: 'ok', text: `Work record marked ${decision}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Review failed.' });
    }
  };

  const handleUpdateProgress = async (project: ProjectRecord, nextProgress: number) => {
    try {
      await updateProjectMeta(project.id, {
        progressPercent: Math.max(0, Math.min(100, nextProgress)),
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  };

  const handleUpdateProjectStatus = async (
    project: ProjectRecord,
    status: ProjectRecord['status'],
  ) => {
    try {
      await updateProjectMeta(project.id, { status });
      setFeedback({ type: 'ok', text: `${project.name} status updated to ${status}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Status update failed.' });
    }
  };

  const handleMediateOrResolveDispute = async (
    dispute: DisputeRecord,
    action: 'mediate' | 'resolve',
  ) => {
    setFeedback(null);
    try {
      if (action === 'resolve') {
        await updateDisputeMediation(dispute.id, {
          status: 'Resolved',
          requiresHumanReview: false,
        });
        setFeedback({ type: 'ok', text: 'Dispute marked Resolved after human review.' });
      } else {
        const med = await runAgnesMediationApi({
          disputeTitle: dispute.title,
          disputeCategory: dispute.category,
          claimDescription: dispute.description,
          disputedAmountInr: dispute.disputedAmountInr,
          attendanceRecords: attendance.filter((a) => a.projectId === dispute.projectId).slice(0, 10),
          workRecords: workRecords.filter((w) => w.projectId === dispute.projectId).slice(0, 10),
          paymentRecords: payments.filter((p) => p.projectId === dispute.projectId).slice(0, 10),
        });
        await updateDisputeMediation(dispute.id, {
          agnesSummary: med.neutralSummary,
          agnesRecommendation: med.recommendedResolution,
          status: med.escalateToHuman ? 'Human Review Required' : 'Agnes Mediating',
          requiresHumanReview: med.escalateToHuman,
        });
        setFeedback({ type: 'ok', text: 'Agnes neutral mediation summary recorded.' });
      }
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Dispute update failed.',
      });
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const ctr = contractors.find((c) => c.userId === msgRecipientId);
    if (!msgProjectId || !ctr || !msgBody.trim()) return;
    try {
      await sendMessageRecord({
        projectId: msgProjectId,
        senderId: uid,
        senderName: account?.displayName || 'Builder',
        senderRole: 'builder',
        recipientId: ctr.userId,
        recipientName: ctr.displayName,
        body: msgBody.trim(),
      });
      setMsgBody('');
      setFeedback({ type: 'ok', text: `Message dispatched to ${ctr.displayName}.` });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to send message.',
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
        role: 'builder',
      });
      setFeedback({
        type: 'ok',
        text: 'Development sample site (CR-HTB-26) created in Firestore with contractor, shift, and work record.',
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Bootstrap failed.' });
      setLoading(false);
    }
  };

  const navigateFromPanel = (target: string) => {
    setInspectProjectId(null);
    if (target === 'attendance' || target === 'audit') setTab('audit');
    else if (target === 'payments') setTab('payments');
    else if (target === 'disputes') setTab('disputes');
    else if (target === 'projects') setTab('projects');
    else setTab('overview');
  };

  const openProjectDetail = (projectId: string) => {
    setInspectProjectId(projectId);
    setTab('projects');
  };

  const navItems: {
    id: BuilderTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'overview', label: 'Command Overview', icon: LayoutDashboard },
    { id: 'projects', label: 'Projects & Sites', icon: Building2, count: projects.length },
    {
      id: 'audit',
      label: 'Approvals & Audit',
      icon: FileCheck2,
      count: kpis.pendingApprovals || undefined,
    },
    { id: 'payments', label: 'Wage & Cash Payouts', icon: CreditCard },
    ...(isAdmin
      ? [{ id: 'cash_admin' as const, label: 'Cash Audit (Admin)', icon: ShieldAlert }]
      : []),
    {
      id: 'disputes',
      label: 'Disputes & Agnes',
      icon: AlertTriangle,
      count: kpis.openDisputes || undefined,
    },
    { id: 'messages', label: 'Contractor Comms', icon: MessageSquare },
    {
      id: 'feedback',
      label: 'Feedback & Mood',
      icon: Star,
      count: feedbackEntries.length || undefined,
    },
  ];

  const builderNavHoverDetail: Record<BuilderTab, string> = {
    overview: 'View portfolio-wide site KPIs, wage run-rates, pending locks, and Agnes alerts.',
    projects: 'Register construction sites, link contractors, and drill into site-level workforce.',
    audit: 'Verify shift attendance to permanently lock wages against retroactive contractor edits.',
    payments:
      'Initiate two-stage OTP-verified Cash Payments and review Razorpay wage disbursements.',
    cash_admin:
      'Admin audit portal for all cash payments, Twilio SMS delivery logs, and worker disputes.',
    disputes: 'Inspect worker wage/attendance disputes and run neutral Agnes AI mediation.',
    messages: 'Send direct operational directives to authorized site contractors.',
    feedback: 'Track persisted site ratings, category scores, and rating-driven Agnes mood.',
  };

  return (
    <div
      data-bb-era={era}
      className="min-h-screen bg-[#07070B] text-zinc-100 flex relative overflow-x-clip"
    >
      <ScrollProgressBar tone="dark" />
      <GlassAmbientBackdrop theme="dark" />

      {/* CODE RED Glassmorphism Builder Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-[#0D0E14]/92 backdrop-blur-xl border-r border-white/[0.1] flex-col justify-between relative z-20">
        <div className="p-5 space-y-6">
          <div className="space-y-1">
            <div className="font-display text-lg font-extrabold tracking-tight text-white">
              Bhritak <span className="text-red-500">Bandhu</span>
            </div>
            <div className="text-xs text-zinc-400 truncate">
              Builder Command · {account?.organization || account?.displayName}
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id && !inspectProjectId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setInspectProjectId(null);
                    setTab(item.id);
                  }}
                  onMouseEnter={() =>
                    hoverCtx?.scheduleHoverExplanation({
                      id: `builder-nav-${item.id}`,
                      title: item.label,
                      detail: builderNavHoverDetail[item.id],
                      state: item.id === 'disputes' && kpis.openDisputes > 0 ? 'warning' : 'listening',
                    })
                  }
                  onMouseLeave={() => hoverCtx?.clearHoverExplanation(`builder-nav-${item.id}`)}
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

          {/* Quick Project Jump List */}
          {projects.length > 0 && (
            <div className="pt-4 border-t border-white/[0.07] space-y-2">
              <div className="text-[11px] font-medium text-zinc-500 px-2">Active Sites</div>
              <div className="space-y-1">
                {projects.slice(0, 5).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openProjectDetail(p.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 ${
                      inspectProjectId === p.id
                        ? 'bg-red-600/20 text-white border border-red-500/35'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">
                      {p.progressPercent}%
                    </span>
                  </button>
                ))}
              </div>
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
            <span>Agnes Guide</span>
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

      {/* Main Command Workspace */}
      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        {/* Elevated Frosted-Glass Command Header */}
        <header className="sticky top-0 z-20 bg-[#08080D]/72 backdrop-blur-2xl border-b border-white/[0.1] px-4 sm:px-6 lg:px-8">
          <div className="h-16 flex items-center justify-between gap-4 max-w-[1600px] mx-auto">
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-zinc-400 hidden sm:inline">Builder</span>
              <span className="text-zinc-600 hidden sm:inline">/</span>
              {inspectedProject ? (
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setInspectProjectId(null)}
                    className="text-zinc-400 hover:text-white text-xs inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Projects</span>
                  </button>
                  <span className="text-zinc-600">/</span>
                  <span className="font-display font-bold text-white truncate">
                    {inspectedProject.name}
                  </span>
                </div>
              ) : (
                <span className="font-display font-bold text-white truncate">
                  {navItems.find((n) => n.id === tab)?.label}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {/* Global Site Scope Filter */}
              {!inspectProjectId && projects.length > 0 && (
                <div className="hidden md:flex items-center gap-1.5 bg-white/[0.05] backdrop-blur-md border border-white/[0.11] rounded-xl px-2.5 h-9">
                  <Filter className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <select
                    aria-label="Filter by construction site"
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="bg-transparent text-xs text-zinc-100 focus:outline-none max-w-[180px]"
                  >
                    <option value="all" className="bg-[#121218]">
                      All Sites ({projects.length})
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
                role="builder"
                notifications={notifications}
                onMarkNotificationRead={(id) => {
                  void markNotificationRead(id).then(() => loadData());
                }}
                simulatedFaceEvents={simulatedFaceEvents}
                onSimulatedFaceEventsChange={setSimulatedFaceEvents}
                attendance={scopedAttendance}
                onReviewAttendance={() => {
                  setInspectProjectId(null);
                  setTab('audit');
                }}
                onNavigateCategory={(cat) => {
                  setInspectProjectId(null);
                  if (cat === 'Payment') setTab('payments');
                  else if (cat === 'Dispute') setTab('disputes');
                  else setTab('audit');
                }}
              />

              <div
                onMouseEnter={() =>
                  hoverCtx?.scheduleHoverExplanation({
                    id: 'builder-new-project',
                    title: 'Register New Construction Site',
                    detail:
                      'Creates a Builder-owned project in Firestore with site code, location, and budget so contractors and crews can be assigned safely.',
                    state: 'listening',
                  })
                }
                onMouseLeave={() => hoverCtx?.clearHoverExplanation('builder-new-project')}
              >
                <MagneticButton
                  type="button"
                  onClick={() => setCreateModal('project')}
                  className="min-h-[36px] px-3.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Project</span>
                </MagneticButton>
              </div>

              <button
                type="button"
                onClick={() => void loadData()}
                aria-label="Sync Firestore records"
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
              onClick={() => {
                setInspectProjectId(null);
                setTab(item.id);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id && !inspectProjectId
                  ? 'bg-red-600 text-white'
                  : 'bg-white/[0.05] text-zinc-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Main Content Canvas */}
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

          {/* High-Density 6-Metric Frosted-Glass Command Strip */}
          <DotMatrixSurface theme="dark" accent="crimson" className="rounded-2xl bb-glass-dark">
            <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
            <div className="p-4 sm:p-5 space-y-1">
              <div className="text-xs text-zinc-400">Active Projects</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums">
                {kpis.activeProjects}
                <span className="text-xs font-normal text-zinc-500 ml-1.5">
                  / {scopedProjects.length} total
                </span>
              </div>
            </div>
            <div className="p-4 sm:p-5 space-y-1">
              <div className="text-xs text-zinc-400">Active Contractors</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums">
                {kpis.activeContractors}
              </div>
            </div>
            <div className="p-4 sm:p-5 space-y-1">
              <div className="text-xs text-zinc-400">Assigned Workforce</div>
              <div className="font-mono text-2xl font-bold text-white tabular-nums">
                {kpis.totalAssignedWorkforce}
              </div>
            </div>
            <div className="p-4 sm:p-5 space-y-1">
              <div className="text-xs text-zinc-400">Pending Approvals</div>
              <div
                className={`font-mono text-2xl font-bold tabular-nums ${
                  kpis.pendingApprovals > 0 ? 'text-amber-400' : 'text-white'
                }`}
              >
                {kpis.pendingApprovals}
              </div>
            </div>
            <div className="p-4 sm:p-5 space-y-1">
              <div className="text-xs text-zinc-400">Verified Wage Spend</div>
              <div className="font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                ₹{kpis.verifiedWageExpenditure.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="p-4 sm:p-5 space-y-1">
              <div className="text-xs text-zinc-400">Dispute Alerts</div>
              <div
                className={`font-mono text-2xl font-bold tabular-nums ${
                  kpis.openDisputes > 0 ? 'text-rose-400' : 'text-zinc-300'
                }`}
              >
                {kpis.openDisputes}
              </div>
            </div>
            </section>
          </DotMatrixSurface>

          {loading ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-zinc-400">
              <Loader2 className="w-6 h-6 animate-spin text-red-400" />
              <span className="text-sm">Synchronizing site command data from Firestore...</span>
            </div>
          ) : inspectedProject ? (
            /* -------------------------------------------------------------- */
            /* PROJECT DETAIL DRILL-DOWN INSPECTOR                            */
            /* -------------------------------------------------------------- */
            <motion.div
              key={`builder-project-${inspectedProject.id}`}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: BB_EASE }}
              className="space-y-6"
            >
              <div className="p-6 rounded-2xl bb-glass-dark-crimson relative overflow-hidden">
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background:
                      'radial-gradient(60% 100% at 100% 0%, rgba(192, 38, 211, 0.14) 0%, rgba(17, 17, 22, 0) 70%)',
                  }}
                />
                <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs text-zinc-400">
                      <span className="font-mono text-red-400 font-semibold">
                        {inspectedProject.siteCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5" />
                        {inspectedProject.siteLocation}
                      </span>
                      {inspectedProject.siteCode === 'CR-HTB-26' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-400">Sample Data</span>
                        </>
                      )}
                    </div>
                    <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                      {inspectedProject.name}
                    </h2>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400 font-mono tabular-nums">
                      <span>Budget: ₹{inspectedProject.budgetInr.toLocaleString('en-IN')}</span>
                      <span>·</span>
                      <span>{inspectedProject.contractorIds.length} contractor(s)</span>
                      <span>·</span>
                      <span>{kpis.totalAssignedWorkforce} assigned worker(s)</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      aria-label="Update project status"
                      value={inspectedProject.status}
                      onChange={(e) =>
                        handleUpdateProjectStatus(
                          inspectedProject,
                          e.target.value as ProjectRecord['status'],
                        )
                      }
                      className="h-9 bg-[#181820] border border-white/15 rounded-lg px-3 text-xs text-white"
                    >
                      <option value="Active">Active</option>
                      <option value="On Hold">On Hold</option>
                      <option value="Completed">Completed</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateProgress(inspectedProject, inspectedProject.progressPercent + 5)
                      }
                      className="h-9 px-3.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white"
                    >
                      +5% Progress
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLinkProjectId(inspectedProject.id);
                        setCreateModal('contractor');
                      }}
                      className="h-9 px-3.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white transition-colors cursor-pointer"
                    >
                      + Associate Contractor
                    </button>
                  </div>
                </div>

                <div className="relative mt-6 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Structural &amp; Execution Progress</span>
                    <span className="font-mono font-bold text-white tabular-nums">
                      {inspectedProject.progressPercent}%
                    </span>
                  </div>
                  <div className="h-2 bg-white/10 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${inspectedProject.progressPercent}%` }}
                      className="h-full bg-gradient-to-r from-red-700 via-red-500 to-rose-400 transition-all duration-300"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-6">
                  <AttendanceTrendChart
                    attendance={scopedAttendance}
                    title={`${inspectedProject.siteCode} Attendance Verification`}
                  />

                  <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                    <h3 className="font-display text-base font-bold text-white">
                      Assigned Site Workforce ({scopedAssignments.length})
                    </h3>
                    {scopedAssignments.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        No workers assigned to this site yet.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="text-xs text-zinc-500 border-b border-white/[0.08]">
                            <tr>
                              <th className="pb-2 font-medium">Worker</th>
                              <th className="pb-2 font-medium">Trade</th>
                              <th className="pb-2 font-medium">Contractor</th>
                              <th className="pb-2 font-medium text-right">Daily Rate</th>
                              <th className="pb-2 font-medium text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {scopedAssignments.map((a) => (
                              <tr key={a.id}>
                                <td className="py-2.5 font-medium text-white">{a.workerName}</td>
                                <td className="py-2.5 text-zinc-400">{a.trade}</td>
                                <td className="py-2.5 text-zinc-400">{a.contractorName}</td>
                                <td className="py-2.5 text-right font-mono tabular-nums text-white">
                                  ₹{a.dailyWageInr.toLocaleString('en-IN')}
                                </td>
                                <td className="py-2.5 text-right">
                                  <StatusText status={a.status} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-6">
                  <WageExpenditureSummary
                    attendance={scopedAttendance}
                    payments={scopedPayments}
                    totalBudgetInr={inspectedProject.budgetInr}
                  />
                  <AgnesContextualPanel
                    role="builder"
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
                </div>
              </div>
            </motion.div>
          ) : (
            <AnimatePresence mode="wait">
              {/* TAB 1: BUILDER EXECUTIVE COMMAND OVERVIEW */}
              {tab === 'overview' && (
                <motion.div
                  key="builder-overview"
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
                          Launch Your Construction Command Centre
                        </h2>
                        <p className="text-xs text-zinc-400 max-w-2xl">
                          Create your first construction site using &ldquo;New Project&rdquo;, or
                          load clearly labelled development sample data (CR-HTB-26) to explore live
                          workforce distribution, approvals, and Agnes monitoring.
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={handleBootstrapSample}
                          className="px-4 py-2.5 bg-white/10 hover:bg-white/15 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap"
                        >
                          <Sparkles className="w-4 h-4 text-amber-400" />
                          <span>Load Sample Data</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCreateModal('project')}
                          className="px-4 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Create Project</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Featured Project Portfolio Row */}
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <h2 className="font-display text-lg font-bold text-white">
                          Active Project Portfolio
                        </h2>
                        <p className="text-xs text-zinc-400">
                          Click any construction site to open its full operational inspector
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('projects')}
                        className="text-xs font-medium text-red-400 hover:text-red-300 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>Manage All Sites</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {scopedProjects.length === 0 ? (
                      <div className="p-10 rounded-xl bg-[#111116] border border-dashed border-white/10 text-center text-sm text-zinc-500">
                        No projects match the current filter.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {scopedProjects.map((p) => {
                          const siteAssignments = assignments.filter((a) => a.projectId === p.id);
                          const siteWorkforce = new Set([
                            ...siteAssignments.map((a) => a.workerId),
                            ...p.workerIds,
                          ]).size;
                          const sitePaid = payments
                            .filter((pay) => pay.projectId === p.id && pay.status === 'Successful')
                            .reduce((s, pay) => s + pay.amountInr, 0);
                          const sitePending =
                            workRecords.filter(
                              (w) => w.projectId === p.id && w.builderReviewStatus === 'Pending',
                            ).length +
                            attendance.filter(
                              (a) => a.projectId === p.id && !a.locked && a.status !== 'Verified',
                            ).length;

                          return (
                            <div
                              key={p.id}
                              onClick={() => openProjectDetail(p.id)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  openProjectDetail(p.id);
                                }
                              }}
                              className="p-5 rounded-2xl bb-glass-dark hover:border-[#2DD4BF]/45 transition-all duration-200 hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between gap-4 group"
                            >
                              <div className="space-y-2.5">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                                      <span className="text-red-400 font-semibold">
                                        {p.siteCode}
                                      </span>
                                      {p.siteCode === 'CR-HTB-26' && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="text-amber-400">Sample Data</span>
                                        </>
                                      )}
                                    </div>
                                    <h3 className="font-display text-base font-bold text-white group-hover:text-red-400 truncate mt-0.5">
                                      {p.name}
                                    </h3>
                                  </div>
                                  <StatusText status={p.status} />
                                </div>

                                <div className="flex items-center gap-1.5 text-xs text-zinc-400 truncate">
                                  <MapPin className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                  <span className="truncate">{p.siteLocation}</span>
                                </div>
                              </div>

                              <div className="space-y-3">
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="text-zinc-500">Completion Progress</span>
                                    <span className="font-mono font-semibold text-white tabular-nums">
                                      {p.progressPercent}%
                                    </span>
                                  </div>
                                  <div className="h-1.5 bg-white/[0.08] rounded-full overflow-hidden">
                                    <div
                                      style={{ width: `${p.progressPercent}%` }}
                                      className="h-full bg-gradient-to-r from-red-700 via-red-500 to-rose-400 rounded-full transition-all"
                                    />
                                  </div>
                                </div>

                                <div className="pt-3 border-t border-white/[0.06] grid grid-cols-3 gap-2 text-xs">
                                  <div>
                                    <div className="text-[11px] text-zinc-500">Workforce</div>
                                    <div className="font-mono font-semibold text-white tabular-nums">
                                      {siteWorkforce}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[11px] text-zinc-500">Paid Wages</div>
                                    <div className="font-mono font-semibold text-emerald-400 tabular-nums">
                                      ₹{sitePaid.toLocaleString('en-IN')}
                                    </div>
                                  </div>
                                  <div className="text-right">
                                    <div className="text-[11px] text-zinc-500">Pending Audit</div>
                                    <div
                                      className={`font-mono font-semibold tabular-nums ${
                                        sitePending > 0 ? 'text-amber-400' : 'text-zinc-400'
                                      }`}
                                    >
                                      {sitePending}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* 3-Column Construction Analytics & Pending Verification Queue */}
                  <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                    <div className="xl:col-span-4">
                      <WorkforceDistributionChart
                        title="Site-Wise Workforce Distribution"
                        subtitle="Assigned headcount & daily wage run-rate per site"
                        slices={workforceBySite}
                        emptyText="Assign contractors and workers to projects to view site distribution."
                        onSelectSlice={openProjectDetail}
                      />
                    </div>

                    <div className="xl:col-span-4">
                      <WageExpenditureSummary
                        attendance={scopedAttendance}
                        payments={scopedPayments}
                        totalBudgetInr={kpis.totalBudget}
                        title="Wage Expenditure Overview"
                      />
                    </div>

                    {/* Actionable Work & Attendance Approvals Queue */}
                    <div className="xl:col-span-4 p-6 rounded-2xl bb-glass-dark flex flex-col justify-between gap-4">
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="font-display text-base font-bold text-white">
                              Awaiting Verification
                            </h3>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Approve work logs or lock verified attendance directly
                            </p>
                          </div>
                          <span className="font-mono text-xs text-amber-400 tabular-nums">
                            {kpis.pendingApprovals} pending
                          </span>
                        </div>

                        {pendingWorkQueue.length === 0 && pendingAttendanceQueue.length === 0 ? (
                          <div className="py-8 text-center text-xs text-zinc-500 border border-dashed border-white/[0.08] rounded-lg">
                            All submitted work logs and attendance shifts have been reviewed.
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {pendingWorkQueue.slice(0, 2).map((wr) => (
                              <div
                                key={wr.id}
                                className="p-3.5 rounded-lg bg-[#07070B] border border-white/[0.07] space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-white truncate">
                                      {wr.taskTitle}
                                    </div>
                                    <div className="text-[11px] text-zinc-400 truncate">
                                      {wr.workerName} · {wr.projectName} · ₹
                                      {wr.agreedWageInr.toLocaleString('en-IN')}
                                    </div>
                                  </div>
                                  <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                                    Work
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleReviewWork(wr.id, 'Approved')}
                                    className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[11px] font-medium"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleReviewWork(wr.id, 'Flagged')}
                                    className="px-2.5 py-1 rounded bg-red-600/20 hover:bg-red-600/30 text-red-300 text-[11px] font-medium"
                                  >
                                    Flag
                                  </button>
                                </div>
                              </div>
                            ))}

                            {pendingAttendanceQueue.slice(0, 2).map((att) => (
                              <div
                                key={att.id}
                                className="p-3.5 rounded-lg bg-[#07070B] border border-white/[0.07] space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-white truncate">
                                      {att.workerName} · {att.shiftType} ({att.dateKey})
                                    </div>
                                    <div className="text-[11px] text-zinc-400 truncate">
                                      {att.projectName} · ₹
                                      {att.wageEarnedInr.toLocaleString('en-IN')}{' '}
                                      {att.otpVerified ? '· OTP Verified' : '· Unconfirmed OTP'}
                                    </div>
                                  </div>
                                  <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                                    Shift
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyAttendance(att.id, 'Verified')}
                                    className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[11px] font-medium"
                                  >
                                    Verify &amp; Lock
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyAttendance(att.id, 'Flagged')}
                                    className="px-2.5 py-1 rounded bg-red-600/20 hover:bg-red-600/30 text-red-300 text-[11px] font-medium"
                                  >
                                    Flag
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setTab('audit')}
                        className="text-xs font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1 pt-2 border-t border-white/[0.06]"
                      >
                        <span>Open Full Approvals &amp; Audit Queue</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </section>

                  {/* Bottom Operational Split: Attendance Trend + Site Activity + Agnes Rail */}
                  <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                    <div className="xl:col-span-7 space-y-6">
                      <AttendanceTrendChart attendance={scopedAttendance} />
                      <SiteActivityTimeline
                        attendance={scopedAttendance}
                        workRecords={scopedWorkRecords}
                        payments={scopedPayments}
                        paymentEvents={paymentEvents}
                        disputes={scopedDisputes}
                        onNavigateTab={navigateFromPanel}
                      />
                    </div>

                    <div className="xl:col-span-5">
                      <AgnesContextualPanel
                        role="builder"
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
                    </div>
                  </section>

                  <OperationalIntelligencePanel
                    theme="dark"
                    anomalies={operationalAnomalies}
                    onInspectCategory={(cat) => {
                      if (cat === 'Payment Risk') setTab('payments');
                      else if (cat === 'Dispute Escalation') setTab('disputes');
                      else setTab('audit');
                    }}
                    onAskAgnes={() => setAgnesOpen(true)}
                  />
                </motion.div>
              )}

              {/* TAB 2: PROJECTS & CONTRACTORS MANAGEMENT */}
              {tab === 'projects' && (
                <motion.div
                  key="builder-projects"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="space-y-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h2 className="font-display text-xl font-bold text-white">
                        Construction Projects &amp; Site Contractors
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Select a project to inspect workforce, approvals, and site expenditure
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setCreateModal('contractor')}
                        className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>Associate Contractor</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateModal('project')}
                        className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>New Project</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-8 space-y-4">
                      {projects.length === 0 ? (
                        <div className="p-10 rounded-xl bg-[#111116] border border-white/[0.08] text-center space-y-3">
                          <p className="text-sm text-zinc-400">No construction projects yet.</p>
                          <button
                            type="button"
                            onClick={() => setCreateModal('project')}
                            className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg cursor-pointer"
                          >
                            Create First Project
                          </button>
                        </div>
                      ) : (
                        projects.map((p) => {
                          const siteWorkers = new Set([
                            ...assignments.filter((a) => a.projectId === p.id).map((a) => a.workerId),
                            ...p.workerIds,
                          ]).size;
                          return (
                            <div
                              key={p.id}
                              className="p-5 rounded-2xl bb-glass-dark hover:border-white/25 transition-all space-y-4"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                  <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
                                    <span className="text-red-400 font-semibold">{p.siteCode}</span>
                                    <span>·</span>
                                    <span>{p.siteLocation}</span>
                                    {p.siteCode === 'CR-HTB-26' && (
                                      <>
                                        <span>·</span>
                                        <span className="text-amber-400">Sample Data</span>
                                      </>
                                    )}
                                  </div>
                                  <h3 className="font-display text-lg font-bold text-white mt-0.5">
                                    {p.name}
                                  </h3>
                                </div>
                                <StatusText status={p.status} />
                              </div>

                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="text-zinc-400">Execution Progress</span>
                                  <span className="font-mono text-white tabular-nums">
                                    {p.progressPercent}%
                                  </span>
                                </div>
                                <div className="h-2 bg-white/10 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-gradient-to-r from-red-700 via-red-500 to-rose-400 transition-all"
                                    style={{ width: `${p.progressPercent}%` }}
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06] text-xs text-zinc-400">
                                <span className="font-mono tabular-nums">
                                  Budget: ₹{p.budgetInr.toLocaleString('en-IN')} ·{' '}
                                  {p.contractorIds.length} contractor(s) · {siteWorkers} worker(s)
                                </span>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateProgress(p, p.progressPercent + 10)}
                                    className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 font-medium cursor-pointer"
                                  >
                                    +10% Progress
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openProjectDetail(p.id)}
                                    className="px-3 py-1.5 rounded-lg bg-red-600/15 hover:bg-red-600/25 border border-red-500/35 text-red-400 font-medium inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <span>Inspect Site</span>
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className="lg:col-span-4 p-6 rounded-2xl bb-glass-dark space-y-4 h-fit">
                      <div className="flex items-center justify-between">
                        <h3 className="font-display text-base font-bold text-white">
                          Associated Contractors ({contractors.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() => setCreateModal('contractor')}
                          className="text-xs text-red-400 hover:text-red-300 font-medium cursor-pointer"
                        >
                          + Add
                        </button>
                      </div>
                      {contractors.length === 0 ? (
                        <p className="text-xs text-zinc-500">No contractors linked yet.</p>
                      ) : (
                        <div className="divide-y divide-white/[0.06]">
                          {contractors.map((c) => (
                            <div key={c.id} className="py-3 space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-medium text-white">
                                  {c.displayName}
                                </span>
                                <span className="font-mono text-[11px] text-zinc-500">
                                  {c.userId.slice(0, 10)}
                                </span>
                              </div>
                              <div className="text-xs text-zinc-400">
                                {c.firmName} · {c.specialization}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* TAB 3: ATTENDANCE & WORK AUDIT */}
              {tab === 'audit' && (
                <motion.div
                  key="builder-audit"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="space-y-6"
                >
                  {/* Search & Filter Toolbar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Search worker, site, or date..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2 bg-[#111116] border border-white/10 rounded-lg text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-500"
                      />
                    </div>
                    <div className="flex items-center gap-1 bg-[#111116] border border-white/10 rounded-lg p-1 overflow-x-auto">
                      {['all', 'Marked', 'OTP Confirmed', 'Verified', 'Flagged'].map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setAuditStatusFilter(st)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                            auditStatusFilter === st
                              ? 'bg-red-600 text-white'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          {st === 'all' ? 'All Shifts' : st}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Wage Protection & Batch Wage-Lock Control Bar */}
                  <div className="p-5 rounded-2xl bb-glass-dark border border-white/[0.09] space-y-4">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
                        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                          <div className="text-[11px] text-zinc-400">Logged Shift Wages</div>
                          <div className="font-mono text-lg font-bold text-white tabular-nums">
                            ₹{wageReconciliation.totalLoggedInr.toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-zinc-500">
                            Skilled ₹{wageReconciliation.skilledWagesInr.toLocaleString('en-IN')} ·
                            Dihadi ₹{wageReconciliation.dihadiWagesInr.toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/25">
                          <div className="text-[11px] text-emerald-300">Permanently Locked</div>
                          <div className="font-mono text-lg font-bold text-emerald-300 tabular-nums">
                            ₹{wageReconciliation.lockedWagesInr.toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-emerald-400/80">
                            {wageReconciliation.lockedShiftCount} immutable shift
                            {wageReconciliation.lockedShiftCount === 1 ? '' : 's'}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-amber-500/[0.08] border border-amber-500/25">
                          <div className="text-[11px] text-amber-300">Awaiting Wage-Lock</div>
                          <div className="font-mono text-lg font-bold text-amber-300 tabular-nums">
                            ₹{wageReconciliation.unlockedPendingInr.toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-amber-400/80">
                            {wageReconciliation.unlockedShiftCount} open shift
                            {wageReconciliation.unlockedShiftCount === 1 ? '' : 's'}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
                          <div className="text-[11px] text-zinc-400">Net Unpaid Balance</div>
                          <div className="font-mono text-lg font-bold text-white tabular-nums">
                            ₹{wageReconciliation.netUnpaidBalanceInr.toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-zinc-500">
                            Paid ₹{wageReconciliation.paidOutInr.toLocaleString('en-IN')} · Queued ₹
                            {wageReconciliation.pendingPayoutInr.toLocaleString('en-IN')}
                          </div>
                        </div>
                      </div>

                      {unlockableShiftIds.length > 0 && (
                        <button
                          type="button"
                          disabled={batchLocking}
                          onClick={handleBatchLockPendingShifts}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors"
                        >
                          <Lock className="w-4 h-4" />
                          <span>
                            {batchLocking
                              ? 'Locking Shifts...'
                              : `Verify & Lock All ${unlockableShiftIds.length} Pending (₹${wageReconciliation.unlockedPendingInr.toLocaleString('en-IN')})`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-base font-bold text-white">
                        Attendance Verification &amp; Immutable Lock ({filteredAttendance.length})
                      </h3>
                      <span className="text-xs text-zinc-500">
                        Verified shifts lock permanently against edits
                      </span>
                    </div>
                    {filteredAttendance.length === 0 ? (
                      <p className="text-sm text-zinc-500">No attendance entries match filter.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="text-xs text-zinc-500 border-b border-white/[0.08]">
                            <tr>
                              <th className="pb-2.5 font-medium">Date</th>
                              <th className="pb-2.5 font-medium">Worker &amp; Site</th>
                              <th className="pb-2.5 font-medium">Evidence</th>
                              <th className="pb-2.5 font-medium text-right">Wage</th>
                              <th className="pb-2.5 font-medium">Status</th>
                              <th className="pb-2.5 font-medium text-right">Builder Action</th>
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
                                <td className="py-3 text-xs text-zinc-400">
                                  {rec.evidenceSource} {rec.otpVerified ? '· OTP' : ''}{' '}
                                  {rec.gpsCoords ? '· GPS' : ''}
                                </td>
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
                                  ) : (
                                    <div className="inline-flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => handleVerifyAttendance(rec.id, 'Verified')}
                                        className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-xs font-medium"
                                      >
                                        Verify &amp; Lock
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleVerifyAttendance(rec.id, 'Flagged')}
                                        className="px-2.5 py-1 rounded bg-red-600/20 hover:bg-red-600/30 text-red-300 text-xs font-medium"
                                      >
                                        Flag
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                    <h3 className="font-display text-base font-bold text-white">
                      Work-Completion Submissions ({scopedWorkRecords.length})
                    </h3>
                    {scopedWorkRecords.length === 0 ? (
                      <p className="text-sm text-zinc-500">No work records submitted yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {scopedWorkRecords.map((wr) => (
                          <div
                            key={wr.id}
                            className="p-4 rounded-xl bg-[#07070B] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-3">
                                <span className="font-semibold text-white">{wr.taskTitle}</span>
                                <StatusText status={wr.builderReviewStatus} />
                              </div>
                              <p className="text-xs text-zinc-400">{wr.workSummary}</p>
                              <div className="text-xs font-mono text-zinc-500 tabular-nums">
                                {wr.workerName} · {wr.projectName} · {wr.dateKey} · ₹
                                {wr.agreedWageInr.toLocaleString('en-IN')}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleReviewWork(wr.id, 'Approved')}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-xs font-medium inline-flex items-center gap-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReviewWork(wr.id, 'Flagged')}
                                className="px-3 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600/30 text-red-300 text-xs font-medium inline-flex items-center gap-1"
                              >
                                <Flag className="w-3.5 h-3.5" />
                                <span>Flag Discrepancy</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}

              {/* TAB 4: WAGE EXPENDITURE & TWO-STAGE CASH PAYMENT VERIFICATION */}
              {tab === 'payments' && (
                <motion.div
                  key="builder-payments"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="space-y-6"
                >
                  <BuilderCashPaymentPanel
                    activeUid={activeUid}
                    builderName={account?.displayName || 'Authorized Site Builder'}
                    defaultPhone={privatePii?.phone}
                    canSwitchDemoPersonas={canSwitchDemoPersonas}
                    projects={scopedProjects}
                    assignments={scopedAssignments}
                  />

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-5">
                      <WageExpenditureSummary
                        attendance={scopedAttendance}
                        payments={scopedPayments}
                        totalBudgetInr={kpis.totalBudget}
                      />
                    </div>
                    <div className="lg:col-span-7 p-6 rounded-2xl bb-glass-dark space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-base font-bold text-white">
                          Append-Only Payment Event Trail
                        </h3>
                        <span className="text-xs font-mono text-zinc-500 tabular-nums">
                          {paymentEvents.length} events
                        </span>
                      </div>
                      {paymentEvents.length === 0 ? (
                        <p className="text-xs text-zinc-500">
                          Payment gateway events will stream here once contractors initiate wage
                          payouts.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                          {paymentEvents.slice(0, 10).map((ev) => (
                            <div
                              key={ev.id}
                              className="p-3 rounded-lg bg-[#0B0B0F] border border-white/[0.06] flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-zinc-300">{ev.eventType}</span>
                                <p className="text-zinc-500 mt-0.5 truncate">{ev.details}</p>
                              </div>
                              <StatusText status={ev.statusAfter} />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Filter Bar */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Search worker, contractor, or payment ID..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-9 pr-3.5 py-2 bg-[#111116] border border-white/10 rounded-lg text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-500"
                      />
                    </div>
                    <div className="flex items-center gap-1 bg-[#111116] border border-white/10 rounded-lg p-1 overflow-x-auto">
                      {['all', 'Successful', 'Pending', 'Processing', 'Under Review', 'Failed'].map(
                        (st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setPaymentStatusFilter(st)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                              paymentStatusFilter === st
                                ? 'bg-red-600 text-white'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            {st === 'all' ? 'All' : st}
                          </button>
                        ),
                      )}
                    </div>
                  </div>

                  <div className="p-6 rounded-2xl bb-glass-dark space-y-4">
                    <h3 className="font-display text-base font-bold text-white">
                      Site Wage Payments Compliance Ledger ({filteredPayments.length})
                    </h3>
                    {filteredPayments.length === 0 ? (
                      <p className="text-sm text-zinc-500">
                        No contractor wage payments match the current filter.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="text-xs text-zinc-500 border-b border-white/[0.08]">
                            <tr>
                              <th className="pb-2.5 font-medium">Payment Ref</th>
                              <th className="pb-2.5 font-medium">Worker &amp; Contractor</th>
                              <th className="pb-2.5 font-medium text-right">Amount</th>
                              <th className="pb-2.5 font-medium">Status</th>
                              <th className="pb-2.5 font-medium text-right">Audit Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {filteredPayments.map((p) => (
                              <tr key={p.id} className="hover:bg-white/[0.02]">
                                <td className="py-3 font-mono text-xs text-zinc-300">
                                  <div>{p.internalPaymentId}</div>
                                  {p.razorpayPaymentId && (
                                    <div className="text-zinc-500">{p.razorpayPaymentId}</div>
                                  )}
                                </td>
                                <td className="py-3">
                                  <div className="font-medium text-white">{p.workerName}</div>
                                  <div className="text-xs text-zinc-500">
                                    By {p.contractorName} · {p.projectName}
                                  </div>
                                </td>
                                <td className="py-3 text-right font-mono font-bold tabular-nums text-white">
                                  ₹{p.amountInr.toLocaleString('en-IN')}
                                </td>
                                <td className="py-3">
                                  <StatusText status={p.status} />
                                </td>
                                <td className="py-3 text-right">
                                  {p.status === 'Successful' || p.status === 'Refunded' ? (
                                    <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
                                      <Lock className="w-3 h-3" /> Finalized
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await builderFlagPaymentUnderReview(p.id);
                                        setFeedback({
                                          type: 'ok',
                                          text: `Payment ${p.internalPaymentId} flagged Under Review.`,
                                        });
                                        await loadData();
                                      }}
                                      className="text-xs text-amber-400 hover:text-amber-300 font-medium"
                                    >
                                      Flag Under Review
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}

              {/* ADMIN TAB: CASH PAYMENT VERIFICATION & DISPUTE AUDIT PORTAL */}
              {tab === 'cash_admin' && isAdmin && (
                <motion.div
                  key="builder-cash-admin"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                >
                  <AdminCashAuditPanel />
                </motion.div>
              )}

              {/* TAB 5: DISPUTES & AGNES CASES */}
              {tab === 'disputes' && (
                <motion.div
                  key="builder-disputes"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-6"
                >
                  <div className="lg:col-span-7 p-6 rounded-2xl bb-glass-dark space-y-4">
                    <h3 className="font-display text-base font-bold text-white">
                      Site Disputes Requiring Oversight ({scopedDisputes.length})
                    </h3>
                    {scopedDisputes.length === 0 ? (
                      <p className="text-sm text-zinc-500">No disputes filed on your projects.</p>
                    ) : (
                      <div className="space-y-4">
                        {scopedDisputes.map((d) => (
                          <div
                            key={d.id}
                            className="p-4 rounded-xl bg-[#07070B] border border-white/[0.08] space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="font-semibold text-white">{d.title}</div>
                                <div className="text-xs text-zinc-500">
                                  {d.projectName} · {d.category} · ₹
                                  {d.disputedAmountInr.toLocaleString('en-IN')}
                                </div>
                              </div>
                              <StatusText status={d.status} />
                            </div>
                            <p className="text-xs text-zinc-400">{d.description}</p>
                            {d.agnesSummary && (
                              <div className="p-3 rounded-lg bg-[#16161E] border border-white/10 text-xs space-y-1">
                                <div className="font-semibold text-red-400">Agnes Neutral Summary</div>
                                <p className="text-zinc-300">{d.agnesSummary}</p>
                                {d.agnesRecommendation && (
                                  <p className="text-zinc-400">
                                    Recommendation: {d.agnesRecommendation}
                                  </p>
                                )}
                              </div>
                            )}
                            {d.status !== 'Resolved' && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => handleMediateOrResolveDispute(d, 'mediate')}
                                  className="px-3 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600/30 text-red-300 text-xs font-medium cursor-pointer"
                                >
                                  Run Agnes Mediation
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMediateOrResolveDispute(d, 'resolve')}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-xs font-medium cursor-pointer"
                                >
                                  Confirm Human Resolution
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-5 space-y-6">
                    <div className="p-6 rounded-2xl bb-glass-dark space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="font-display text-base font-bold text-white">Agnes Cases</h3>
                        <button
                          type="button"
                          onClick={() => setAgnesOpen(true)}
                          className="text-xs text-red-400 hover:text-red-300 font-medium cursor-pointer"
                        >
                          Run New Audit
                        </button>
                      </div>
                      {agnesCases.length === 0 ? (
                        <p className="text-xs text-zinc-500">
                          Run Agnes Moderation Audit or Vision to log review cases here.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {agnesCases.slice(0, 6).map((c) => (
                            <div
                              key={c.id}
                              className="p-3.5 rounded-lg bg-[#07070B] border border-white/[0.06] space-y-1"
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-white">
                                  {c.category}
                                </span>
                                <StatusText status={c.riskLevel} />
                              </div>
                              <p className="text-xs text-zinc-400">{c.summary}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="p-6 rounded-2xl bb-glass-dark space-y-3">
                      <h3 className="font-display text-sm font-bold text-white">
                        Append-Only Agnes Audit Log
                      </h3>
                      {agnesLogs.length === 0 ? (
                        <p className="text-xs text-zinc-500">No Agnes audit events logged yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {agnesLogs.slice(0, 6).map((l) => (
                            <div
                              key={l.id}
                              className="text-xs p-2.5 rounded bg-[#0B0B0F] border border-white/[0.05]"
                            >
                              <div className="font-mono text-zinc-300">{l.actionType}</div>
                              <div className="text-zinc-500 mt-0.5">{l.summary}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}

              {/* TAB 6: MESSAGES */}
              {tab === 'messages' && (
                <motion.div
                  key="builder-messages"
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
                      Message Site Contractor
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
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      required
                      value={msgRecipientId}
                      onChange={(e) => setMsgRecipientId(e.target.value)}
                      className="w-full bb-glass-dark-input rounded-lg px-3 py-2.5 text-sm"
                    >
                      <option value="">Select Contractor</option>
                      {contractors.map((c) => (
                        <option key={c.id} value={c.userId}>
                          {c.displayName} ({c.firmName})
                        </option>
                      ))}
                    </select>
                    <textarea
                      required
                      rows={3}
                      placeholder="Site instruction, audit query, or milestone directive..."
                      value={msgBody}
                      onChange={(e) => setMsgBody(e.target.value)}
                      className="w-full bb-glass-dark-input rounded-lg p-3 text-sm"
                    />
                    <button
                      type="submit"
                      className="w-full py-2.5 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      Send Directive
                    </button>
                  </form>

                  <div className="lg:col-span-7 p-6 rounded-2xl bb-glass-dark space-y-4">
                    <h3 className="font-display text-base font-bold text-white">
                      Communication Thread
                    </h3>
                    {messages.length === 0 ? (
                      <p className="text-sm text-zinc-400">No messages exchanged yet.</p>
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
              {!inspectProjectId && tab === 'feedback' && (
                <motion.div
                  key="builder-feedback"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.26, ease: BB_EASE }}
                >
                  <FeedbackDashboardPanel
                    uid={uid}
                    authorName={account?.displayName || 'Builder'}
                    authorRole="builder"
                    authorPersona="builder"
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

      {/* Create Project / Associate Contractor Frosted-Glass Modal */}
      <AnimatePresence>
        {createModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setCreateModal(null);
            }}
            className="fixed inset-0 z-50 bg-black/72 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.24, ease: BB_EASE }}
              className="w-full max-w-lg rounded-2xl bb-glass-dark-elevated p-6 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-white">
                  {createModal === 'project'
                    ? 'Create Construction Project'
                    : 'Register & Associate Contractor'}
                </h3>
                <button
                  type="button"
                  onClick={() => setCreateModal(null)}
                  aria-label="Close modal"
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

            {createModal === 'project' ? (
              <form onSubmit={handleCreateProject} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs text-zinc-400">Project Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Meridian Commercial Tower"
                    value={projName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setProjName(val);
                      const check = validateBoundedText(val, 'Project name', 2, 140);
                      if (check.message) {
                        hoverCtx?.setValidationReaction({
                          fieldId: 'builder-proj-name',
                          state: check.agnesState,
                          message: check.message,
                        });
                      } else {
                        hoverCtx?.clearValidationReaction('builder-proj-name');
                      }
                    }}
                    onBlur={() => hoverCtx?.clearValidationReaction('builder-proj-name')}
                    className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs text-zinc-400">Site Location</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Outer Ring Road, Bengaluru"
                    value={projLocation}
                    onChange={(e) => {
                      const val = e.target.value;
                      setProjLocation(val);
                      const check = validateBoundedText(val, 'Site location', 2, 200);
                      if (check.message) {
                        hoverCtx?.setValidationReaction({
                          fieldId: 'builder-proj-loc',
                          state: check.agnesState,
                          message: check.message,
                        });
                      } else {
                        hoverCtx?.clearValidationReaction('builder-proj-loc');
                      }
                    }}
                    onBlur={() => hoverCtx?.clearValidationReaction('builder-proj-loc')}
                    className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs text-zinc-400">Site Code</label>
                    <input
                      type="text"
                      required
                      placeholder="CR-01"
                      value={projCode}
                      onChange={(e) => {
                        const val = e.target.value;
                        setProjCode(val);
                        const check = validateSiteCode(val);
                        if (check.message) {
                          hoverCtx?.setValidationReaction({
                            fieldId: 'builder-proj-code',
                            state: check.agnesState,
                            message: check.message,
                          });
                        } else {
                          hoverCtx?.clearValidationReaction('builder-proj-code');
                        }
                      }}
                      onBlur={() => hoverCtx?.clearValidationReaction('builder-proj-code')}
                      className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm font-mono uppercase text-white"
                    />
                    {projCode.trim().length > 0 && (
                      <p
                        className={`text-[11px] ${
                          validateSiteCode(projCode).severity === 'error'
                            ? 'text-rose-400'
                            : validateSiteCode(projCode).severity === 'warning'
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {validateSiteCode(projCode).message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-zinc-400">Budget (INR ₹)</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={projBudget}
                      onChange={(e) => {
                        const val = e.target.value;
                        setProjBudget(val);
                        const check = validateProjectBudgetInr(val);
                        if (check.message) {
                          hoverCtx?.setValidationReaction({
                            fieldId: 'builder-proj-budget',
                            state: check.agnesState,
                            message: check.message,
                          });
                        } else {
                          hoverCtx?.clearValidationReaction('builder-proj-budget');
                        }
                      }}
                      onBlur={() => hoverCtx?.clearValidationReaction('builder-proj-budget')}
                      className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm font-mono tabular-nums text-white"
                    />
                    {projBudget.trim().length > 0 && (
                      <p
                        className={`text-[11px] ${
                          validateProjectBudgetInr(projBudget).severity === 'error'
                            ? 'text-rose-400'
                            : validateProjectBudgetInr(projBudget).severity === 'warning'
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {validateProjectBudgetInr(projBudget).message}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateModal(null)}
                    className="px-4 py-2 text-xs text-zinc-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    Create Project
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleCreateAndLinkContractor} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs text-zinc-400">Link to Construction Site</label>
                  <select
                    value={linkProjectId}
                    onChange={(e) => setLinkProjectId(e.target.value)}
                    className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">Optional — Link Later</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.siteCode} · {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  required
                  placeholder="Contractor Lead Name"
                  value={ctrName}
                  onChange={(e) => setCtrName(e.target.value)}
                  className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Contracting Firm Name"
                  value={ctrFirm}
                  onChange={(e) => setCtrFirm(e.target.value)}
                  className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Specialization (e.g., RCC & Structural Framing)"
                  value={ctrSpec}
                  onChange={(e) => setCtrSpec(e.target.value)}
                  className="w-full bg-[#16161C] border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white"
                />
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateModal(null)}
                    className="px-4 py-2 text-xs text-zinc-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    Associate Contractor
                  </button>
                </div>
              </form>
            )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {!agnesOpen && (
        <AgnesFloatingCompanion
          state={agnesSystemState}
          theme="dark"
          role="builder"
          activeSection={tab}
          greetingText="Need a quick summary of site approvals, wage compliance, or open disputes? Click me for contextual tips."
          alertText={
            kpis.openDisputes > 0
              ? `${kpis.openDisputes} open dispute(s) awaiting review across your projects.`
              : null
          }
          onOpen={() => setAgnesOpen(true)}
          bottomOffsetClass="bottom-5"
        />
      )}

      <AgnesDrawer
        open={agnesOpen}
        onClose={() => setAgnesOpen(false)}
        role="builder"
        uid={uid}
        userName={account?.displayName || 'Builder'}
        contextSummary={{
          projectsCount: projects.length,
          contractorsCount: contractors.length,
          assignedWorkforce: kpis.totalAssignedWorkforce,
          pendingApprovals: kpis.pendingApprovals,
          attendanceSample: scopedAttendance.slice(0, 10),
          workRecordsSample: scopedWorkRecords.slice(0, 10),
          paymentsSample: scopedPayments.slice(0, 10),
          disputesSample: scopedDisputes.slice(0, 5),
        }}
        systemState={agnesSystemState}
        onAuditSaved={() => void loadData()}
      />
    </div>
  );
}
