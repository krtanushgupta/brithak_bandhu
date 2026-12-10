import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Bell,
  CalendarCheck,
  CheckCircle2,
  CreditCard,
  HardHat,
  KeyRound,
  Loader2,
  LogOut,
  MapPin,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Star,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  acknowledgeAssignment,
  bootstrapConnectedSiteWorkspace,
  confirmAttendanceWithOtp,
  createAttendanceRecord,
  createDisputeRecord,
  createVerificationRecord,
  getTodayDateKey,
  listAssignmentsForRole,
  listAttendanceForRole,
  listDisputesForRole,
  listFeedbackEntriesForUser,
  listNotificationsForUser,
  listPaymentsForRole,
  listVerificationRecordsForUser,
  listWorkersForRole,
  listWorkRecordsForRole,
  markNotificationRead,
  updateDisputeMediation,
  updateSkilledWorkerProfile,
  updateWorkerVerificationStatus,
  workerAcknowledgeAttendance,
} from '../services/firestoreService';
import {
  confirmVerificationOtpApi,
  generateWorkOtpApi,
  initiateVerificationOtpApi,
  listPendingWorkOtpsApi,
  runAgnesMediationApi,
  verifyWorkOtpApi,
  type PendingAttendanceOtpSummary,
} from '../services/apiClient';
import { AgnesDrawer } from '../components/AgnesDrawer';
import { DemoPersonaSwitcher } from '../components/DemoPersonaSwitcher';
import { FeedbackDashboardPanel } from '../components/FeedbackDashboardPanel';
import { OperationalIntelligencePanel } from '../components/OperationalIntelligencePanel';
import { UnifiedNotificationCenter } from '../components/UnifiedNotificationCenter';
import { WorkerCashVerificationPanel } from '../components/WorkerCashVerificationPanel';
import { DEMO_PERSONAS } from '../data/demoPersonas';
import {
  analyzeOperationalAnomalies,
  buildInitialSimulatedFaceEvents,
  type SimulatedFaceVerificationEvent,
} from '../utils/attendanceIntelligence';
import { computeFeedbackAnalytics } from '../utils/feedbackAnalytics';
import {
  validateBoundedText,
  validateDailyWageInr,
  validateMaskedLast4,
} from '../utils/smartFormValidation';
import { computeShiftWageInr, scopeWorkerRecordsByPersona } from '../utils/wageLedger';
import {
  AgnesFloatingCompanion,
  AgnesMascot,
  deriveAgnesSystemState,
  useAgnesHoverContext,
} from '../components/agnes';
import { StatusText } from '../components/StatusText';
import {
  BB_EASE,
  DotMatrixSurface,
  GlassAmbientBackdrop,
  MagneticButton,
  ScrollProgressBar,
  ScrollReveal,
} from '../components/ui/MotionPrimitives';
import type {
  AttendanceRecord,
  DisputeRecord,
  FeedbackEntryRecord,
  NotificationRecord,
  PaymentRecord,
  SiteAssignment,
  VerificationRecord,
  WorkerProfile,
  WorkRecord,
} from '../types';

type WorkerTab = 'today' | 'wages' | 'verify' | 'disputes' | 'feedback';

export function WorkerDashboard() {
  const {
    firebaseUser,
    activeUid,
    account,
    canSwitchDemoPersonas,
    activeDemoPersona,
    setDemoPersona,
    configStatus,
    logout,
  } = useAuth();
  const hoverCtx = useAgnesHoverContext();
  const [tab, setTab] = useState<WorkerTab>('today');
  const [loading, setLoading] = useState(true);
  const [agnesOpen, setAgnesOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [assignments, setAssignments] = useState<SiteAssignment[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [workRecords, setWorkRecords] = useState<WorkRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [verifications, setVerifications] = useState<VerificationRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [feedbackEntries, setFeedbackEntries] = useState<FeedbackEntryRecord[]>([]);
  const [workerProfile, setWorkerProfile] = useState<WorkerProfile | null>(null);
  const [simulatedFaceEvents, setSimulatedFaceEvents] = useState<SimulatedFaceVerificationEvent[]>(
    () => buildInitialSimulatedFaceEvents(),
  );

  // Skilled Worker structured profile editor state
  const [editingProfile, setEditingProfile] = useState(false);
  const [editTrade, setEditTrade] = useState('');
  const [editSkills, setEditSkills] = useState('');
  const [editExpYears, setEditExpYears] = useState('5');
  const [editSummary, setEditSummary] = useState('');
  const [editDailyWage, setEditDailyWage] = useState('950');
  const [savingProfile, setSavingProfile] = useState(false);

  // Attendance & OTP state
  const [markingShift, setMarkingShift] = useState(false);
  const [pendingOtps, setPendingOtps] = useState<PendingAttendanceOtpSummary[]>([]);
  const [requestingWorkOtp, setRequestingWorkOtp] = useState(false);
  const [otpTargetId, setOtpTargetId] = useState<string | null>(null);
  const [otpIdInput, setOtpIdInput] = useState('');
  const [otpCodeInput, setOtpCodeInput] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  // Identity Verification state (never stores raw Aadhaar/OTP in DB or exposes OTP in UI)
  const [docType, setDocType] = useState<VerificationRecord['documentType']>('Aadhaar (eKYC Ref)');
  const [last4, setLast4] = useState('');
  const [verSessionId, setVerSessionId] = useState<string | null>(null);
  const [verMaskedDestination, setVerMaskedDestination] = useState<string | null>(null);
  const [devNotice, setDevNotice] = useState<string | null>(null);
  const [verOtpInput, setVerOtpInput] = useState('');
  const [verBusy, setVerBusy] = useState(false);

  // Dispute form state
  const [disputeCategory, setDisputeCategory] =
    useState<DisputeRecord['category']>('Unpaid Wages');
  const [disputeTitle, setDisputeTitle] = useState('');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [disputeAmount, setDisputeAmount] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [mediatingId, setMediatingId] = useState<string | null>(null);

  const uid = firebaseUser?.uid || '';

  const loadData = useCallback(async () => {
    if (!uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [asgn, att, wrk, pay, disp, ver, notif, pendingRes, fbks, workerDocs] =
        await Promise.all([
          listAssignmentsForRole(uid, 'worker'),
          listAttendanceForRole(uid, 'worker'),
          listWorkRecordsForRole(uid, 'worker'),
          listPaymentsForRole(uid, 'worker'),
          listDisputesForRole(uid, 'worker'),
          listVerificationRecordsForUser(uid, 'worker'),
          listNotificationsForUser(uid),
          listPendingWorkOtpsApi().catch(() => ({ pending: [] })),
          listFeedbackEntriesForUser(uid).catch(() => []),
          listWorkersForRole(uid, 'worker').catch(() => []),
        ]);
      setAssignments(asgn);
      setAttendance(att);
      setWorkRecords(wrk);
      setPayments(pay);
      setDisputes(disp);
      setVerifications(ver);
      setNotifications(notif);
      setPendingOtps(pendingRes.pending || []);
      setFeedbackEntries(fbks);
      const wp = workerDocs[0] || null;
      setWorkerProfile(wp);
      if (wp) {
        setEditTrade(wp.trade || '');
        setEditSkills((wp.skills || []).join(', '));
        setEditExpYears(String(wp.experienceYears ?? 5));
        setEditSummary(wp.workProfileSummary || '');
        setEditDailyWage(String(wp.dailyWageInr || 950));
      }
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const isDihadiPersona = activeDemoPersona === 'dihadi_worker';
  const personaProfile = DEMO_PERSONAS[isDihadiPersona ? 'dihadi_worker' : 'skilled_worker'];

  const scoped = useMemo(
    () =>
      scopeWorkerRecordsByPersona({
        persona: isDihadiPersona ? 'dihadi_worker' : 'skilled_worker',
        assignments,
        attendance,
        workRecords,
        payments,
        disputes,
      }),
    [isDihadiPersona, assignments, attendance, workRecords, payments, disputes],
  );

  const scopedAssignments = scoped.assignments;
  const scopedAttendance = scoped.attendance;
  const scopedWorkRecords = scoped.workRecords;
  const scopedPayments = scoped.payments;
  const scopedDisputes = scoped.disputes;

  const primaryAssignment = scopedAssignments[0] || null;

  const activeWorkerDisplayName = scoped.isMultiPersonaWorkspace
    ? primaryAssignment?.workerName || personaProfile.sampleName
    : account?.displayName || personaProfile.sampleName;

  const cashWorkerId = canSwitchDemoPersonas && activeUid
    ? `${activeUid}::${isDihadiPersona ? 'dihadi' : 'skilled'}`
    : activeUid;

  const displayedSkills = useMemo(() => {
    if (isDihadiPersona) return [];
    if (workerProfile?.skills && workerProfile.skills.length > 0) return workerProfile.skills;
    return personaProfile.skills || [];
  }, [isDihadiPersona, workerProfile, personaProfile]);

  const displayedExperienceYears = isDihadiPersona
    ? 0
    : typeof workerProfile?.experienceYears === 'number' && workerProfile.experienceYears > 0
      ? workerProfile.experienceYears
      : personaProfile.experienceYears || 7;

  const displayedProfileSummary = isDihadiPersona
    ? ''
    : workerProfile?.workProfileSummary || personaProfile.workProfileSummary || '';

  const feedbackAnalytics = useMemo(
    () => computeFeedbackAnalytics(feedbackEntries),
    [feedbackEntries],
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

  const metrics = useMemo(() => {
    const totalEarned = scopedAttendance.reduce((sum, a) => sum + (a.wageEarnedInr || 0), 0);
    const lockedWagesInr = scopedAttendance
      .filter((a) => a.locked || a.status === 'Verified')
      .reduce((sum, a) => sum + (a.wageEarnedInr || 0), 0);
    const completedPaid = scopedPayments
      .filter((p) => p.status === 'Successful')
      .reduce((sum, p) => sum + (p.amountInr || 0), 0);
    const pendingWages = Math.max(0, totalEarned - completedPaid);
    const todayKey = getTodayDateKey();
    const todayAttendance =
      (primaryAssignment
        ? scopedAttendance.find(
            (a) => a.dateKey === todayKey && a.assignmentId === primaryAssignment.id,
          )
        : null) ||
      scopedAttendance.find((a) => a.dateKey === todayKey) ||
      null;
    const latestVerStatus = verifications[0]?.status || account?.verificationStatus || 'Pending';
    return {
      totalEarned,
      lockedWagesInr,
      completedPaid,
      pendingWages,
      todayAttendance,
      latestVerStatus,
    };
  }, [scopedAttendance, scopedPayments, verifications, account, primaryAssignment]);

  const handleSaveSkilledProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid) return;
    const wageCheck = validateDailyWageInr(editDailyWage);
    if (!wageCheck.valid) {
      setFeedback({ type: 'err', text: wageCheck.message });
      return;
    }
    setSavingProfile(true);
    setFeedback(null);
    try {
      const skillsArr = editSkills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 15);
      await updateSkilledWorkerProfile({
        uid,
        displayName: account?.displayName || activeWorkerDisplayName,
        trade: editTrade.trim() || personaProfile.trade,
        skills: skillsArr,
        experienceYears: Number(editExpYears) || 0,
        workProfileSummary: editSummary.trim(),
        dailyWageInr: Number(editDailyWage) || 950,
      });
      setEditingProfile(false);
      setFeedback({ type: 'ok', text: 'Skilled Worker profile saved to Firestore.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save worker profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  const captureGps = (): Promise<string> =>
    new Promise((resolve) => {
      if (!navigator.geolocation) {
        resolve('');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(`${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`),
        () => resolve(''),
        { timeout: 4000 },
      );
    });

  const handleAcknowledgeAssignment = async (asgnId: string) => {
    setFeedback(null);
    try {
      await acknowledgeAssignment(asgnId);
      setFeedback({ type: 'ok', text: 'Site assignment acknowledged.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to acknowledge.' });
    }
  };

  const handleMarkTodayAttendance = async (shiftType: 'Full Day' | 'Half Day' | 'Overtime') => {
    if (!primaryAssignment || !uid) return;
    setMarkingShift(true);
    setFeedback(null);
    try {
      const gpsCoords = await captureGps();
      await createAttendanceRecord({
        assignment: primaryAssignment,
        dateKey: getTodayDateKey(),
        shiftType,
        recordedByUid: uid,
        evidenceSource: 'Worker',
        gpsCoords,
      });
      setFeedback({
        type: 'ok',
        text: gpsCoords
          ? `Today's ${shiftType} attendance marked with GPS (${gpsCoords}).`
          : `Today's ${shiftType} attendance marked.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not mark attendance.' });
    } finally {
      setMarkingShift(false);
    }
  };

  const handleAcknowledgeAttendance = async (attId: string) => {
    setFeedback(null);
    try {
      const gpsCoords = await captureGps();
      await workerAcknowledgeAttendance(attId, gpsCoords);
      setFeedback({ type: 'ok', text: 'Shift attendance confirmed.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Unable to confirm.' });
    }
  };

  const handleRequestAttendanceOtp = async (rec: AttendanceRecord) => {
    setRequestingWorkOtp(true);
    setFeedback(null);
    try {
      const res = await generateWorkOtpApi({
        workEventId: rec.id,
        workerId: uid,
        workerName: rec.workerName,
        assignmentId: rec.assignmentId,
        projectId: rec.projectId,
        projectName: rec.projectName,
        builderId: rec.builderId,
        dateKey: rec.dateKey,
        shiftType: rec.shiftType,
        dailyWageInr: rec.wageEarnedInr,
      });
      setOtpTargetId(rec.id);
      setOtpIdInput(res.otpId);
      setOtpCodeInput('');
      setFeedback({
        type: 'ok',
        text: `6-digit Attendance OTP sent via SMS to ${res.maskedDestination} (Ref: ${res.otpId}).`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to dispatch attendance OTP.',
      });
    } finally {
      setRequestingWorkOtp(false);
    }
  };

  const handleOpenOtpForm = (rec: AttendanceRecord) => {
    const matching = pendingOtps.find((p) => p.workEventId === rec.id);
    setOtpTargetId(rec.id);
    setOtpIdInput(matching?.otpId || '');
    setOtpCodeInput('');
  };

  const handleVerifyWorkOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpTargetId || !uid) return;
    const targetAttendance = attendance.find((a) => a.id === otpTargetId);
    if (!targetAttendance) {
      setFeedback({ type: 'err', text: 'Matching attendance record not found.' });
      return;
    }
    setVerifyingOtp(true);
    setFeedback(null);
    try {
      const gpsCoords = await captureGps();
      const res = await verifyWorkOtpApi({
        otpId: otpIdInput.trim() || undefined,
        code: otpCodeInput.trim(),
        workEventId: targetAttendance.id,
        assignmentId: targetAttendance.assignmentId,
        projectId: targetAttendance.projectId,
      });
      await confirmAttendanceWithOtp({
        attendanceId: targetAttendance.id,
        attestationHash: res.attestationHash,
        verifierUid: uid,
        assignmentId: targetAttendance.assignmentId,
        projectId: targetAttendance.projectId,
        gpsCoords,
      });
      setOtpTargetId(null);
      setOtpIdInput('');
      setOtpCodeInput('');
      setFeedback({ type: 'ok', text: '6-Digit Work OTP verified server-side and recorded.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'OTP verification failed.' });
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleInitiateVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(last4.trim())) {
      setFeedback({ type: 'err', text: 'Enter only the last 4 digits of your document.' });
      return;
    }
    setVerBusy(true);
    setFeedback(null);
    try {
      const res = await initiateVerificationOtpApi({
        documentType: docType,
        maskedLast4: last4.trim(),
      });
      if (res.devMockMode && res.sessionId) {
        setVerSessionId(res.sessionId);
        setVerMaskedDestination(res.maskedDestination || null);
        setDevNotice(res.notice || null);
      } else {
        await createVerificationRecord({
          workerId: uid,
          workerName: account?.displayName || 'Worker',
          contractorId: primaryAssignment?.contractorId || '',
          documentType: docType,
          maskedLast4: last4.trim(),
          verificationMode: 'authorized_provider',
          status: 'Pending',
        });
        setFeedback({
          type: 'ok',
          text: res.message || 'Verification request recorded with Pending status.',
        });
        await loadData();
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Verification error.' });
    } finally {
      setVerBusy(false);
    }
  };

  const handleConfirmDevOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verSessionId) return;
    setVerBusy(true);
    setFeedback(null);
    try {
      const res = await confirmVerificationOtpApi({
        sessionId: verSessionId,
        code: verOtpInput.trim(),
      });
      await createVerificationRecord({
        workerId: uid,
        workerName: account?.displayName || 'Worker',
        contractorId: primaryAssignment?.contractorId || '',
        documentType: docType,
        maskedLast4: last4.trim(),
        verificationMode: 'dev_mock_otp',
        status: 'Under Review',
        agnesVisionNote: res.note,
      });
      await updateWorkerVerificationStatus(uid, 'Under Review').catch(() => undefined);
      setVerSessionId(null);
      setVerMaskedDestination(null);
      setVerOtpInput('');
      setLast4('');
      setFeedback({
        type: 'ok',
        text: 'Development OTP confirmed. Status moved to Under Review pending authorized human check.',
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'OTP confirmation failed.' });
    } finally {
      setVerBusy(false);
    }
  };

  const handleCreateDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryAssignment) {
      setFeedback({ type: 'err', text: 'You need an active site assignment before filing a dispute.' });
      return;
    }
    setSubmittingDispute(true);
    setFeedback(null);
    try {
      await createDisputeRecord({
        projectId: primaryAssignment.projectId,
        projectName: primaryAssignment.projectName,
        builderId: primaryAssignment.builderId,
        contractorId: primaryAssignment.contractorId,
        workerId: uid,
        raisedByUid: uid,
        raisedByName: account?.displayName || 'Worker',
        category: disputeCategory,
        title: disputeTitle.trim(),
        description: disputeDesc.trim(),
        disputedAmountInr: Number(disputeAmount) || 0,
      });
      setDisputeTitle('');
      setDisputeDesc('');
      setDisputeAmount('');
      setFeedback({ type: 'ok', text: 'Dispute recorded. You can request Agnes Neutral Mediation below.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not submit dispute.' });
    } finally {
      setSubmittingDispute(false);
    }
  };

  const handleRequestAgnesMediation = async (dispute: DisputeRecord) => {
    setMediatingId(dispute.id);
    setFeedback(null);
    try {
      const res = await runAgnesMediationApi({
        disputeTitle: dispute.title,
        disputeCategory: dispute.category,
        claimDescription: dispute.description,
        disputedAmountInr: dispute.disputedAmountInr,
        attendanceRecords: attendance.slice(0, 10),
        workRecords: workRecords.slice(0, 10),
        paymentRecords: payments.slice(0, 10),
      });
      await updateDisputeMediation(dispute.id, {
        agnesSummary: res.neutralSummary,
        agnesRecommendation: res.recommendedResolution,
        status: res.escalateToHuman ? 'Human Review Required' : 'Agnes Mediating',
        requiresHumanReview: res.escalateToHuman,
      });
      setFeedback({
        type: 'ok',
        text: 'Agnes reviewed your attendance and payment logs and recorded a neutral summary.',
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Mediation failed.' });
    } finally {
      setMediatingId(null);
    }
  };

  const handleBootstrapSample = async () => {
    if (!uid || !account) return;
    setLoading(true);
    try {
      await bootstrapConnectedSiteWorkspace({
        uid,
        displayName: account.displayName,
        role: 'worker',
      });
      setFeedback({ type: 'ok', text: 'Sample site assignment and shift record created in Firestore.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to load sample site.' });
      setLoading(false);
    }
  };

  const agnesContext = {
    role: 'worker',
    activeDemoPersona,
    workerCategory: isDihadiPersona ? 'profileless_dihadi' : 'skilled',
    workerName: activeWorkerDisplayName,
    skills: displayedSkills,
    experienceYears: displayedExperienceYears,
    totalEarnedInr: metrics.totalEarned,
    lockedWagesInr: metrics.lockedWagesInr,
    completedPaidInr: metrics.completedPaid,
    pendingWagesInr: metrics.pendingWages,
    verificationStatus: metrics.latestVerStatus,
    assignmentsCount: scopedAssignments.length,
    todayAttendance: metrics.todayAttendance
      ? {
          dateKey: metrics.todayAttendance.dateKey,
          shiftType: metrics.todayAttendance.shiftType,
          status: metrics.todayAttendance.status,
          otpVerified: metrics.todayAttendance.otpVerified,
          locked: metrics.todayAttendance.locked,
        }
      : null,
    recentPayments: scopedPayments.slice(0, 5).map((p) => ({
      amountInr: p.amountInr,
      status: p.status,
      transactionReference: p.transactionReference,
    })),
    openDisputes: scopedDisputes.filter((d) => d.status !== 'Resolved').length,
  };

  const agnesSystemState = useMemo(
    () =>
      deriveAgnesSystemState({
        role: 'worker',
        isBusy:
          markingShift ||
          verifyingOtp ||
          verBusy ||
          submittingDispute ||
          savingProfile ||
          Boolean(mediatingId),
        feedbackType: feedback?.type ?? null,
        openDisputesCount: scopedDisputes.filter((d) => d.status !== 'Resolved').length,
        anomalousPaymentsCount: scopedPayments.filter(
          (p) => p.status === 'Failed' || p.status === 'Under Review',
        ).length,
        flaggedAttendanceCount: scopedAttendance.filter((a) => a.status === 'Flagged').length,
        averageFeedbackRating: feedbackAnalytics.totalCount > 0 ? feedbackAnalytics.averageRating : null,
        lowFeedbackCount: feedbackAnalytics.lowRatingCount,
      }),
    [
      markingShift,
      verifyingOtp,
      verBusy,
      submittingDispute,
      savingProfile,
      mediatingId,
      feedback,
      scopedDisputes,
      scopedPayments,
      scopedAttendance,
      feedbackAnalytics,
    ],
  );

  const workerAgnesAlert = useMemo(() => {
    const openDisp = disputes.filter((d) => d.status !== 'Resolved').length;
    if (openDisp > 0) {
      return `${openDisp} open wage or attendance dispute${openDisp > 1 ? 's' : ''}. Tap to review with Agnes.`;
    }
    const flaggedAtt = attendance.filter((a) => a.status === 'Flagged').length;
    if (flaggedAtt > 0) {
      return `${flaggedAtt} attendance shift needs review. Agnes can help clarify.`;
    }
    return null;
  }, [disputes, attendance]);

  return (
    <div
      data-bb-worker-portal="true"
      className="min-h-screen bg-[#FAF9F6] text-zinc-950 pb-24 lg:pb-12 relative overflow-x-clip"
    >
      <ScrollProgressBar tone="light" />
      <GlassAmbientBackdrop theme="light" />

      {/* Bright, Simple Mobile-First Worker Top Bar */}
      <header className="sticky top-0 z-30 bg-[#FAF9F6]/92 backdrop-blur-xl border-b border-zinc-900/[0.08]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-red-700/10 border border-red-700/25 flex items-center justify-center shrink-0">
              <HardHat className="w-4 h-4 text-red-700" />
            </div>
            <span className="font-display font-extrabold text-base sm:text-lg tracking-tight text-zinc-950 truncate">
              Bhritak <span className="text-red-700">Bandhu</span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canSwitchDemoPersonas && (
              <div className="hidden md:flex">
                <DemoPersonaSwitcher
                  activePersona={activeDemoPersona}
                  onSelect={setDemoPersona}
                  theme="light"
                />
              </div>
            )}
            <UnifiedNotificationCenter
              theme="light"
              role="worker"
              notifications={notifications}
              onMarkNotificationRead={(id) => {
                void markNotificationRead(id).then(() => loadData());
              }}
              simulatedFaceEvents={simulatedFaceEvents}
              onSimulatedFaceEventsChange={setSimulatedFaceEvents}
              attendance={scopedAttendance}
              onReviewAttendance={() => setTab('today')}
              onNavigateCategory={(cat) => {
                if (cat === 'Payment') setTab('wages');
                else if (cat === 'Dispute') setTab('disputes');
                else if (cat === 'Verification') setTab('verify');
                else setTab('today');
              }}
            />
            <MagneticButton
              type="button"
              onClick={() => setAgnesOpen(true)}
              className="min-h-[40px] pl-2 pr-3.5 bg-red-700 hover:bg-red-800 text-white text-xs sm:text-sm font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shadow-xs cursor-pointer"
            >
              <AgnesMascot state={agnesSystemState} size="xs" theme="light" interactive={false} />
              <span>Ask Agnes</span>
            </MagneticButton>
            <button
              type="button"
              onClick={logout}
              aria-label="Sign out"
              className="min-w-[40px] min-h-[40px] rounded-xl bg-white/80 border border-zinc-900/10 hover:bg-white hover:border-zinc-900/20 flex items-center justify-center text-zinc-600 hover:text-zinc-950 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 pt-7 space-y-7">
        {/* Persona Mode Banner (Distinguishes Skilled Worker vs Profile-Less Dihadi Worker) */}
        <div
          onMouseEnter={() =>
            hoverCtx?.scheduleHoverExplanation({
              id: 'worker-persona-banner',
              title: personaProfile.title,
              detail: personaProfile.summary,
              state: isDihadiPersona ? 'greeting' : 'listening',
            })
          }
          onMouseLeave={() => hoverCtx?.clearHoverExplanation('worker-persona-banner')}
          className={`rounded-2xl px-4 py-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
            isDihadiPersona
              ? 'bg-amber-50/95 border-amber-400/50 text-amber-950'
              : 'bg-white/85 border-zinc-900/10 text-zinc-800'
          }`}
        >
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display font-bold text-sm">
                {personaProfile.title}
              </span>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-black/5">
                {personaProfile.badgeText}
              </span>
            </div>
            <p className={isDihadiPersona ? 'text-amber-900/90' : 'text-zinc-600'}>
              {personaProfile.summary}
            </p>
          </div>
          {canSwitchDemoPersonas && (
            <div className="md:hidden shrink-0">
              <DemoPersonaSwitcher
                activePersona={activeDemoPersona}
                onSelect={setDemoPersona}
                theme="light"
                compact
              />
            </div>
          )}
        </div>

        {/* Greeting + Verification + Desktop Tab Switcher */}
        <ScrollReveal y={14}>
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-950">
                Namaste, {activeWorkerDisplayName}
              </h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-600">
                <span>
                  {isDihadiPersona
                    ? 'Daily-Wage Dihadi (Zero-Profile Mode)'
                    : primaryAssignment?.trade || account?.trade || personaProfile.trade}
                </span>
                <span aria-hidden="true" className="text-zinc-400">
                  ·
                </span>
                {isDihadiPersona ? (
                  <span className="text-xs font-semibold text-amber-800">
                    Instant Site Token · No Formal Profile Required
                  </span>
                ) : (
                  <StatusText status={metrics.latestVerStatus} theme="light" />
                )}
                <span aria-hidden="true" className="text-zinc-400">
                  ·
                </span>
                <span className="font-mono text-xs text-zinc-500 tabular-nums">
                  {getTodayDateKey()}
                </span>
              </div>
            </div>

            <div className="hidden lg:flex items-center gap-1.5 bb-glass-light rounded-2xl p-1.5">
              {[
                { id: 'today' as const, label: "Today's Work" },
                { id: 'wages' as const, label: 'Wages & Payments' },
                { id: 'verify' as const, label: isDihadiPersona ? 'Optional ID' : 'Identity Verify' },
                {
                  id: 'disputes' as const,
                  label: unreadCount > 0 ? `Disputes (${unreadCount})` : 'Disputes',
                },
                { id: 'feedback' as const, label: 'Feedback' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`px-3.5 py-2 text-sm font-medium rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                    tab === item.id
                      ? 'bg-red-700 text-white shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-950 hover:bg-[#101015]/[0.04]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </ScrollReveal>

        {/* High-Visibility Worker Wage Summary Strip (Bright Frosted Glass KPIs with Agnes Hover) */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <ScrollReveal delay={0.04}>
            <div
              onMouseEnter={() =>
                hoverCtx?.scheduleHoverExplanation({
                  id: 'worker-kpi-earned',
                  title: 'Total Earned & Locked Wages',
                  detail: `Shows total logged shift wages across all active sites. ₹${metrics.lockedWagesInr.toLocaleString('en-IN')} is permanently locked in Firestore against retroactive contractor edits.`,
                  state: metrics.lockedWagesInr > 0 ? 'success' : 'listening',
                })
              }
              onMouseLeave={() => hoverCtx?.clearHoverExplanation('worker-kpi-earned')}
            >
              <DotMatrixSurface
                theme="light"
                accent="neutral"
                className="p-5 sm:p-6 rounded-2xl bb-glass-light transition-transform duration-200 hover:-translate-y-0.5"
              >
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-zinc-600">Total Earned Wages</div>
                  <div className="font-mono text-3xl font-bold text-zinc-950 tabular-nums">
                    ₹{metrics.totalEarned.toLocaleString('en-IN')}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {scopedAttendance.length} logged shift{scopedAttendance.length === 1 ? '' : 's'} · ₹
                    {metrics.lockedWagesInr.toLocaleString('en-IN')} wage-locked
                  </div>
                </div>
              </DotMatrixSurface>
            </div>
          </ScrollReveal>

          <ScrollReveal delay={0.1}>
            <div
              onMouseEnter={() =>
                hoverCtx?.scheduleHoverExplanation({
                  id: 'worker-kpi-pending',
                  title: 'Pending Wage Balance',
                  detail:
                    'Difference between your logged shift earnings and completed payment receipts. If overdue, open Disputes to request neutral Agnes mediation.',
                  state: metrics.pendingWages > 0 ? 'warning' : 'success',
                })
              }
              onMouseLeave={() => hoverCtx?.clearHoverExplanation('worker-kpi-pending')}
            >
              <DotMatrixSurface
                theme="light"
                accent="crimson"
                className="p-5 sm:p-6 rounded-2xl bb-glass-light border-amber-600/25 transition-transform duration-200 hover:-translate-y-0.5"
              >
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-amber-800">Pending Wages</div>
                  <div className="font-mono text-3xl font-bold text-amber-700 tabular-nums">
                    ₹{metrics.pendingWages.toLocaleString('en-IN')}
                  </div>
                  <div className="text-xs text-zinc-600">Awaiting verified Razorpay settlement</div>
                </div>
              </DotMatrixSurface>
            </div>
          </ScrollReveal>

          <ScrollReveal delay={0.16}>
            <div
              onMouseEnter={() =>
                hoverCtx?.scheduleHoverExplanation({
                  id: 'worker-kpi-paid',
                  title: 'Completed Immutable Payouts',
                  detail:
                    'Every Successful payout is locked permanently in Firestore with a verified transaction reference so your receipt can never be deleted.',
                  state: 'success',
                })
              }
              onMouseLeave={() => hoverCtx?.clearHoverExplanation('worker-kpi-paid')}
            >
              <DotMatrixSurface
                theme="light"
                accent="emerald"
                className="p-5 sm:p-6 rounded-2xl bb-glass-light border-emerald-600/25 transition-transform duration-200 hover:-translate-y-0.5"
              >
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-emerald-700">Completed Payments</div>
                  <div className="font-mono text-3xl font-bold text-emerald-700 tabular-nums">
                    ₹{metrics.completedPaid.toLocaleString('en-IN')}
                  </div>
                  <div className="text-xs text-zinc-600">
                    {scopedPayments.filter((p) => p.status === 'Successful').length} verified receipt
                    {scopedPayments.filter((p) => p.status === 'Successful').length === 1 ? '' : 's'}
                  </div>
                </div>
              </DotMatrixSurface>
            </div>
          </ScrollReveal>
        </section>

        <AnimatePresence>
          {feedback && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: BB_EASE }}
              className={`p-4 rounded-2xl text-sm flex items-center justify-between gap-3 border shadow-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50/95 border-emerald-600/25 text-emerald-950'
                  : 'bg-rose-50/95 border-rose-600/25 text-rose-950'
              }`}
            >
              <span className="font-medium">{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-xs font-semibold underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-600">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-700" />
            <span className="text-sm font-medium">Loading your work and wage records...</span>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {/* TAB 1: TODAY'S WORK & ATTENDANCE */}
            {tab === 'today' && (
              <motion.div
                key="worker-today"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: BB_EASE }}
                className="grid grid-cols-1 lg:grid-cols-12 gap-6"
              >
                {/* Today's Assignment & High-Touch Action Controls */}
                <div className="lg:col-span-7 space-y-6">
                  {/* Direct Quick Access to Cash Payment Verification OTP & Confirmations */}
                  <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-300/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-amber-900">
                        <KeyRound className="w-3.5 h-3.5 text-red-700" />
                        <span>Cash Wage Protection · Two-Stage Verification</span>
                      </div>
                      <p className="text-xs text-zinc-700">
                        Generate your single-use 6-digit Cash OTP before receiving cash, or confirm/dispute recorded cash payments.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('wages')}
                      className="px-4 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-bold rounded-xl whitespace-nowrap cursor-pointer shrink-0"
                    >
                      Open Cash Verification →
                    </button>
                  </div>

                  <DotMatrixSurface
                    theme="light"
                    accent="crimson"
                    className="p-6 rounded-2xl bb-glass-light-elevated"
                  >
                    <div className="space-y-5">
                      <div className="flex items-center justify-between gap-3">
                        <h2 className="font-display text-xl font-bold text-zinc-950">
                          Today&apos;s Work
                        </h2>
                        <button
                          type="button"
                          onClick={() => void loadData()}
                          className="text-xs font-medium text-zinc-600 hover:text-zinc-950 inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg hover:bg-zinc-900/[0.04] transition-colors cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Refresh</span>
                        </button>
                      </div>

                      {!primaryAssignment ? (
                        <div className="py-6 space-y-4">
                          <p className="text-sm text-zinc-600 leading-relaxed">
                            No site assignment linked to your account yet. Your Contractor can assign
                            you using your account profile, or you can load a sample site assignment
                            to explore every workflow right now.
                          </p>
                          <MagneticButton
                            type="button"
                            onClick={handleBootstrapSample}
                            className="min-h-[48px] px-5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 transition-colors shadow-xs cursor-pointer"
                          >
                            <Sparkles className="w-4 h-4" />
                            <span>Load Sample Site Assignment</span>
                          </MagneticButton>
                        </div>
                      ) : (
                        <div className="space-y-5">
                          <div className="p-4 sm:p-5 rounded-xl bg-white/85 border border-zinc-900/[0.09] space-y-2 shadow-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-display text-lg font-bold text-zinc-950">
                                {primaryAssignment.projectName}
                              </span>
                              <StatusText status={primaryAssignment.status} theme="light" />
                            </div>
                            <div className="text-sm text-zinc-600">
                              Contractor:{' '}
                              <strong className="text-zinc-900">
                                {primaryAssignment.contractorName}
                              </strong>{' '}
                              · {primaryAssignment.trade}
                            </div>
                            <div className="font-mono text-base font-bold text-zinc-950 tabular-nums pt-0.5">
                              Agreed Daily Rate: ₹
                              {primaryAssignment.dailyWageInr.toLocaleString('en-IN')} / day
                            </div>
                          </div>

                          {!primaryAssignment.workerAcknowledged && (
                            <button
                              type="button"
                              onClick={() => handleAcknowledgeAssignment(primaryAssignment.id)}
                              className="w-full min-h-[52px] bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-base rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer"
                            >
                              <CheckCircle2 className="w-5 h-5" />
                              <span>Accept &amp; Acknowledge Site Assignment</span>
                            </button>
                          )}

                          {metrics.todayAttendance ? (
                            <div className="p-4 sm:p-5 rounded-xl bg-emerald-50/90 border border-emerald-600/25 space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-emerald-900">
                                  Attendance Marked for {metrics.todayAttendance.dateKey}
                                </span>
                                <StatusText status={metrics.todayAttendance.status} theme="light" />
                              </div>
                              <div className="text-xs text-zinc-700 flex flex-wrap gap-x-4 gap-y-1">
                                <span>Shift: {metrics.todayAttendance.shiftType}</span>
                                <span className="font-mono font-semibold text-zinc-900 tabular-nums">
                                  Wage: ₹{metrics.todayAttendance.wageEarnedInr}
                                </span>
                                {metrics.todayAttendance.gpsCoords && (
                                  <span className="inline-flex items-center gap-1 text-zinc-600">
                                    <MapPin className="w-3 h-3" />
                                    {metrics.todayAttendance.gpsCoords}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-2 pt-1">
                                {!metrics.todayAttendance.workerAcknowledged &&
                                  !metrics.todayAttendance.locked && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleAcknowledgeAttendance(metrics.todayAttendance!.id)
                                      }
                                      className="min-h-[44px] px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                                    >
                                      Confirm My Shift
                                    </button>
                                  )}
                                {!metrics.todayAttendance.otpVerified &&
                                  !metrics.todayAttendance.locked && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenOtpForm(metrics.todayAttendance!)}
                                        className="min-h-[44px] px-4 bg-white border border-zinc-900/15 hover:border-red-700 text-zinc-950 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                      >
                                        <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                                        <span>Enter 6-Digit Work OTP</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={requestingWorkOtp}
                                        onClick={() =>
                                          handleRequestAttendanceOtp(metrics.todayAttendance!)
                                        }
                                        className="min-h-[44px] px-4 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-50 text-red-800 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                                      >
                                        {requestingWorkOtp
                                          ? 'Sending SMS...'
                                          : 'Send Attendance SMS OTP'}
                                      </button>
                                    </>
                                  )}
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              <div className="text-sm font-semibold text-zinc-800">
                                {isDihadiPersona
                                  ? `One-Tap Dihadi Shift Check-In (${getTodayDateKey()}) — Zero Profile Needed`
                                  : `Mark Today's Attendance (${getTodayDateKey()})`}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                {(['Full Day', 'Half Day', 'Overtime'] as const).map((shift) => {
                                  const previewWage = computeShiftWageInr(
                                    primaryAssignment.dailyWageInr,
                                    shift,
                                  );
                                  return (
                                    <button
                                      key={shift}
                                      type="button"
                                      disabled={markingShift}
                                      onClick={() => handleMarkTodayAttendance(shift)}
                                      className="min-h-[56px] px-4 py-2 bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white font-semibold text-sm rounded-xl transition-colors shadow-xs cursor-pointer flex flex-col items-center justify-center"
                                    >
                                      <span>{markingShift ? 'Saving...' : `Mark ${shift}`}</span>
                                      <span className="font-mono text-[11px] text-red-100 tabular-nums">
                                        ₹{previewWage.toLocaleString('en-IN')} locked rate
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {otpTargetId && (
                            <form
                              onSubmit={handleVerifyWorkOtp}
                              className="p-4 sm:p-5 rounded-xl bg-white border border-red-300 shadow-xs space-y-3"
                            >
                              <div className="text-sm font-bold text-zinc-950">
                                Confirm 6-Digit Site Work OTP
                              </div>
                              <p className="text-xs text-zinc-600 leading-relaxed">
                                Enter the 6-digit attendance OTP delivered to your mobile via SMS.
                                {pendingOtps.find((p) => p.workEventId === otpTargetId)
                                  ? ` Active OTP sent to ${pendingOtps.find((p) => p.workEventId === otpTargetId)?.maskedDestination}.`
                                  : ''}
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <input
                                  type="text"
                                  placeholder="OTP Ref ID (auto-filled if active)"
                                  value={otpIdInput}
                                  onChange={(e) => setOtpIdInput(e.target.value)}
                                  className="bb-glass-light-input rounded-xl px-3.5 py-2.5 text-sm font-mono placeholder:text-zinc-400"
                                />
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  autoComplete="one-time-code"
                                  required
                                  maxLength={6}
                                  placeholder="6-digit SMS code"
                                  value={otpCodeInput}
                                  onChange={(e) =>
                                    setOtpCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                                  }
                                  className="bb-glass-light-input rounded-xl px-3.5 py-2.5 text-sm font-mono tracking-widest placeholder:text-zinc-400"
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="submit"
                                  disabled={verifyingOtp || otpCodeInput.length !== 6}
                                  className="min-h-[44px] px-4 bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer"
                                >
                                  {verifyingOtp ? 'Verifying...' : 'Verify OTP'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setOtpTargetId(null)}
                                  className="min-h-[44px] px-4 text-xs font-medium text-zinc-600 hover:text-zinc-950 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}
                    </div>
                  </DotMatrixSurface>

                  {/* Skilled Worker Structured Trade & Skills Profile OR Profile-Less Dihadi Instant Pass */}
                  {!isDihadiPersona ? (
                    <div className="p-6 rounded-2xl bb-glass-light space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h2 className="font-display text-lg font-bold text-zinc-950">
                            Skilled Worker Trade &amp; Skills Profile
                          </h2>
                          <p className="text-xs text-zinc-500">
                            Verified skills, experience, and wage rate linked directly to your
                            Firestore worker profile.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (!editingProfile) {
                              setEditTrade(
                                workerProfile?.trade || primaryAssignment?.trade || personaProfile.trade,
                              );
                              setEditSkills(displayedSkills.join(', '));
                              setEditExpYears(String(displayedExperienceYears));
                              setEditSummary(displayedProfileSummary);
                              setEditDailyWage(
                                String(
                                  workerProfile?.dailyWageInr ||
                                    primaryAssignment?.dailyWageInr ||
                                    950,
                                ),
                              );
                            }
                            setEditingProfile((prev) => !prev);
                          }}
                          className="px-3 py-1.5 rounded-lg border border-zinc-900/15 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                        >
                          {editingProfile ? 'Cancel' : 'Edit Skills'}
                        </button>
                      </div>

                      {editingProfile ? (
                        <form onSubmit={handleSaveSkilledProfile} className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <input
                              type="text"
                              required
                              maxLength={80}
                              value={editTrade}
                              onChange={(e) => setEditTrade(e.target.value)}
                              placeholder="Primary Trade"
                              className="sm:col-span-2 bb-glass-light-input rounded-xl px-3.5 py-2 text-sm"
                            />
                            <input
                              type="number"
                              min={0}
                              max={60}
                              value={editExpYears}
                              onChange={(e) => setEditExpYears(e.target.value)}
                              placeholder="Years Exp"
                              className="bb-glass-light-input rounded-xl px-3.5 py-2 text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <input
                              type="text"
                              maxLength={240}
                              value={editSkills}
                              onChange={(e) => setEditSkills(e.target.value)}
                              placeholder="Comma-separated skills (e.g., Rebar Tying, Blueprint Reading)"
                              className="sm:col-span-2 bb-glass-light-input rounded-xl px-3.5 py-2 text-sm"
                            />
                            <input
                              type="number"
                              min={100}
                              max={50000}
                              value={editDailyWage}
                              onChange={(e) => setEditDailyWage(e.target.value)}
                              placeholder="Daily Rate ₹"
                              className="bb-glass-light-input rounded-xl px-3.5 py-2 text-sm font-mono tabular-nums"
                            />
                          </div>
                          <input
                            type="text"
                            maxLength={300}
                            value={editSummary}
                            onChange={(e) => setEditSummary(e.target.value)}
                            placeholder="Work history summary (projects, certifications, specialties)"
                            className="w-full bb-glass-light-input rounded-xl px-3.5 py-2 text-sm"
                          />
                          <button
                            type="submit"
                            disabled={savingProfile}
                            className="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            {savingProfile ? 'Saving to Firestore...' : 'Save Skilled Profile'}
                          </button>
                        </form>
                      ) : (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-700">
                            <span className="font-semibold text-zinc-950">
                              {workerProfile?.trade || primaryAssignment?.trade || personaProfile.trade}
                            </span>
                            <span>·</span>
                            <span className="font-mono font-semibold text-emerald-800">
                              {displayedExperienceYears} yrs experience
                            </span>
                            <span>·</span>
                            <span className="font-mono font-semibold text-zinc-900">
                              ₹
                              {(
                                workerProfile?.dailyWageInr ||
                                primaryAssignment?.dailyWageInr ||
                                950
                              ).toLocaleString('en-IN')}
                              /day
                            </span>
                          </div>
                          {displayedSkills.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {displayedSkills.map((skill) => (
                                <span
                                  key={skill}
                                  className="px-2.5 py-1 rounded-lg bg-zinc-900/[0.06] border border-zinc-900/10 text-xs font-medium text-zinc-800"
                                >
                                  {skill}
                                </span>
                              ))}
                            </div>
                          )}
                          {displayedProfileSummary && (
                            <p className="text-xs text-zinc-600 leading-relaxed">
                              {displayedProfileSummary}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-5 rounded-2xl bg-amber-50/90 border border-amber-300/70 space-y-2 text-xs text-amber-950">
                      <div className="font-display text-sm font-bold">
                        Profile-Less Dihadi Site Pass · Equal Wage Protection
                      </div>
                      <p className="leading-relaxed text-amber-900">
                        You do not need a resume, trade certificate, or formal profile to use
                        Bhritak Bandhu. Your shifts, 6-digit Attendance OTPs, permanent Builder
                        wage-locks (₹{primaryAssignment?.dailyWageInr || 650}/day), and Agnes
                        dispute support use the exact same accountability ledger as Skilled Workers.
                      </p>
                    </div>
                  )}

                  {/* Daily Work Records */}
                  <div className="p-6 rounded-2xl bb-glass-light space-y-4">
                    <h2 className="font-display text-lg font-bold text-zinc-950">
                      Daily Work Records
                    </h2>
                    {scopedWorkRecords.length === 0 ? (
                      <p className="text-sm text-zinc-500">No work completion logs submitted yet.</p>
                    ) : (
                      <div className="divide-y divide-zinc-900/[0.08]">
                        {scopedWorkRecords.map((wr) => (
                          <div key={wr.id} className="py-3.5 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-sm text-zinc-950">
                                {wr.taskTitle}
                              </span>
                              <StatusText status={wr.builderReviewStatus} theme="light" />
                            </div>
                            <p className="text-xs text-zinc-600">{wr.workSummary}</p>
                            <div className="text-xs text-zinc-500 font-mono tabular-nums">
                              {wr.dateKey} · ₹{wr.agreedWageInr.toLocaleString('en-IN')}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Attendance History + Operational Intelligence */}
                <div className="lg:col-span-5 space-y-6 h-fit">
                  <div className="p-6 rounded-2xl bb-glass-light space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-lg font-bold text-zinc-950">
                        Attendance History
                      </h2>
                      <CalendarCheck className="w-4 h-4 text-zinc-500" />
                    </div>
                    {scopedAttendance.length === 0 ? (
                      <p className="text-sm text-zinc-500">Your daily shifts will appear here.</p>
                    ) : (
                      <div className="divide-y divide-zinc-900/[0.08]">
                        {scopedAttendance.map((rec) => (
                          <div
                            key={rec.id}
                            className="py-3.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-sm font-semibold text-zinc-950 truncate">
                                {rec.dateKey} · {rec.shiftType}
                              </div>
                              <div className="text-xs text-zinc-600 truncate">
                                {rec.projectName}
                                {rec.otpVerified ? ' · OTP Verified' : ''}
                                {rec.locked ? ' · Wage Locked' : ''}
                              </div>
                            </div>
                            <div className="text-right shrink-0 space-y-0.5">
                              <div className="font-mono text-sm font-bold text-zinc-950 tabular-nums">
                                ₹{rec.wageEarnedInr.toLocaleString('en-IN')}
                              </div>
                              <StatusText status={rec.status} theme="light" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <OperationalIntelligencePanel
                    theme="light"
                    anomalies={operationalAnomalies}
                    onInspectCategory={(cat) => {
                      if (cat === 'Dispute Escalation') setTab('disputes');
                      else if (cat === 'Payment Risk') setTab('wages');
                      else setTab('today');
                    }}
                    onAskAgnes={() => setAgnesOpen(true)}
                  />
                </div>
              </motion.div>
            )}

            {/* TAB 2: CASH VERIFICATION & WAGE PAYMENT HISTORY */}
            {tab === 'wages' && (
              <motion.div
                key="worker-wages"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: BB_EASE }}
                className="space-y-6"
              >
                <WorkerCashVerificationPanel
                  workerId={cashWorkerId}
                  workerName={activeWorkerDisplayName}
                />

                <div className="p-6 rounded-2xl bb-glass-light-elevated space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-xl font-bold text-zinc-950">
                        Digital Payment History &amp; Receipts
                      </h2>
                      <p className="text-xs text-zinc-600 mt-0.5">
                        Only server-reconciled Razorpay transactions are marked Successful.
                      </p>
                    </div>
                    <Wallet className="w-5 h-5 text-emerald-700 hidden sm:block" />
                  </div>

                  {scopedPayments.length === 0 ? (
                    <p className="text-sm text-zinc-600 py-6">
                      No digital wage payments initiated yet. Pending wages total{' '}
                      <span className="font-mono font-semibold text-zinc-950 tabular-nums">
                        ₹{metrics.pendingWages.toLocaleString('en-IN')}
                      </span>
                      .
                    </p>
                  ) : (
                    <div className="divide-y divide-zinc-900/[0.08]">
                      {scopedPayments.map((p) => (
                        <div
                          key={p.id}
                          className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-base font-bold text-zinc-950">
                                {p.projectName}
                              </span>
                              {p.routeMode === 'demo_simulated_settlement' && (
                                <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                  Demo Simulated Status
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-zinc-600">
                              From: {p.contractorName} · Ref:{' '}
                              <span className="font-mono text-zinc-800">
                                {p.transactionReference || p.internalPaymentId}
                              </span>
                            </div>
                            {p.razorpayPaymentId && (
                              <div className="text-xs font-mono text-zinc-500">
                                Razorpay ID: {p.razorpayPaymentId}
                              </div>
                            )}
                          </div>
                          <div className="sm:text-right space-y-1">
                            <div className="font-mono text-xl font-bold text-zinc-950 tabular-nums">
                              ₹{p.amountInr.toLocaleString('en-IN')}
                            </div>
                            <StatusText status={p.status} theme="light" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB 3: IDENTITY VERIFICATION */}
            {tab === 'verify' && (
              <motion.div
                key="worker-verify"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: BB_EASE }}
                className="grid grid-cols-1 lg:grid-cols-12 gap-6"
              >
                <div className="lg:col-span-7 p-6 rounded-2xl bb-glass-light-elevated space-y-5">
                  <div className="space-y-1">
                    <h2 className="font-display text-xl font-bold text-zinc-950 flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-emerald-700" />
                      <span>Worker Identity Verification</span>
                    </h2>
                    <p className="text-xs text-zinc-600 leading-relaxed">
                      Bhritak Bandhu never stores raw Aadhaar numbers or identity OTPs. Submit only
                      the last 4 digits to initiate verification.
                    </p>
                  </div>

                  {configStatus?.devMockVerificationEnabled && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-600/25 text-xs text-amber-900">
                      Development Mode Active: OTP verification uses a clearly labelled local
                      development test flow (not UIDAI).
                    </div>
                  )}

                  {!verSessionId ? (
                    <form onSubmit={handleInitiateVerification} className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-zinc-700">
                          Document Type
                        </label>
                        <select
                          value={docType}
                          onChange={(e) =>
                            setDocType(e.target.value as VerificationRecord['documentType'])
                          }
                          className="w-full min-h-[48px] bb-glass-light-input rounded-xl px-3.5 text-sm"
                        >
                          <option value="Aadhaar (eKYC Ref)">Aadhaar (Authorized eKYC Ref)</option>
                          <option value="e-Shram Card">e-Shram Card</option>
                          <option value="Voter ID">Voter ID</option>
                          <option value="PAN">PAN</option>
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-zinc-700">
                          Last 4 Digits Only (Masked)
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={4}
                          pattern="\d{4}"
                          placeholder="e.g. 4821"
                          value={last4}
                          onChange={(e) => {
                            const cleaned = e.target.value.replace(/\D/g, '').slice(0, 4);
                            setLast4(cleaned);
                            const check = validateMaskedLast4(e.target.value);
                            if (check.message) {
                              hoverCtx?.setValidationReaction({
                                fieldId: 'worker-last4',
                                state: check.agnesState,
                                message: check.message,
                              });
                            } else {
                              hoverCtx?.clearValidationReaction('worker-last4');
                            }
                          }}
                          onBlur={() => hoverCtx?.clearValidationReaction('worker-last4')}
                          className="w-full min-h-[48px] bb-glass-light-input rounded-xl px-3.5 font-mono text-lg tracking-widest placeholder:text-zinc-400"
                        />
                        {last4.length > 0 && (
                          <p
                            className={`text-[11px] ${
                              validateMaskedLast4(last4).valid
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {validateMaskedLast4(last4).message}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-3">
                        <button
                          type="submit"
                          disabled={verBusy}
                          className="min-h-[48px] px-5 bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                        >
                          {verBusy ? 'Initiating...' : 'Start Verification'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAgnesOpen(true)}
                          className="min-h-[48px] px-5 bg-white border border-zinc-900/15 hover:border-zinc-900/35 text-zinc-900 text-sm font-medium rounded-xl transition-colors cursor-pointer"
                        >
                          Use Agnes Vision Photo Assist
                        </button>
                      </div>
                    </form>
                  ) : (
                    <form onSubmit={handleConfirmDevOtp} className="space-y-4">
                      {devNotice && <p className="text-xs text-amber-800">{devNotice}</p>}
                      {verMaskedDestination && (
                        <div className="p-3.5 rounded-xl bg-white border border-zinc-900/10 text-xs text-zinc-700">
                          Verification OTP dispatched via SMS to{' '}
                          <span className="font-mono font-bold text-zinc-950">
                            {verMaskedDestination}
                          </span>
                          .
                        </div>
                      )}
                      <input
                        type="text"
                        required
                        maxLength={6}
                        placeholder="Enter 6-digit OTP"
                        value={verOtpInput}
                        onChange={(e) => setVerOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-full min-h-[48px] bb-glass-light-input rounded-xl px-4 font-mono text-lg tracking-widest placeholder:text-zinc-400"
                      />
                      <button
                        type="submit"
                        disabled={verBusy}
                        className="min-h-[48px] px-6 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl cursor-pointer"
                      >
                        {verBusy ? 'Confirming...' : 'Confirm Verification OTP'}
                      </button>
                    </form>
                  )}
                </div>

                <div className="lg:col-span-5 p-6 rounded-2xl bb-glass-light space-y-4 h-fit">
                  <h3 className="font-display text-lg font-bold text-zinc-950">
                    Verification History
                  </h3>
                  {verifications.length === 0 ? (
                    <p className="text-sm text-zinc-500">No verification requests submitted yet.</p>
                  ) : (
                    <div className="divide-y divide-zinc-900/[0.08]">
                      {verifications.map((v) => (
                        <div key={v.id} className="py-3.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-zinc-950">
                              {v.documentType} · ****{v.maskedLast4}
                            </span>
                            <StatusText status={v.status} theme="light" />
                          </div>
                          <div className="text-xs text-zinc-500">Mode: {v.verificationMode}</div>
                          {v.agnesVisionNote && (
                            <p className="text-xs text-zinc-600">{v.agnesVisionNote}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB 4: DISPUTES & NOTIFICATIONS */}
            {tab === 'disputes' && (
              <motion.div
                key="worker-disputes"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: BB_EASE }}
                className="grid grid-cols-1 lg:grid-cols-12 gap-6"
              >
                <div className="lg:col-span-7 space-y-6">
                  <form
                    onSubmit={handleCreateDispute}
                    className="p-6 rounded-2xl bb-glass-light-elevated space-y-4"
                  >
                    <h2 className="font-display text-xl font-bold text-zinc-950 flex items-center gap-2">
                      <AlertTriangle className="w-5 h-5 text-amber-600" />
                      <span>Raise Wage or Attendance Dispute</span>
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        value={disputeCategory}
                        onChange={(e) =>
                          setDisputeCategory(e.target.value as DisputeRecord['category'])
                        }
                        className="min-h-[46px] bb-glass-light-input rounded-xl px-3.5 text-sm"
                      >
                        <option value="Unpaid Wages">Unpaid Wages</option>
                        <option value="Attendance Mismatch">Attendance Mismatch</option>
                        <option value="Work Proof Conflict">Work Proof Conflict</option>
                        <option value="Other">Other</option>
                      </select>
                      <input
                        type="number"
                        min={0}
                        max={500000}
                        placeholder="Disputed Amount (₹)"
                        value={disputeAmount}
                        onChange={(e) => setDisputeAmount(e.target.value)}
                        className="min-h-[46px] bb-glass-light-input rounded-xl px-3.5 text-sm font-mono tabular-nums placeholder:text-zinc-400"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      maxLength={160}
                      placeholder="Short issue summary (e.g., 2 days overtime not paid)"
                      value={disputeTitle}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDisputeTitle(val);
                        const check = validateBoundedText(val, 'Dispute summary', 3, 160);
                        if (check.message) {
                          hoverCtx?.setValidationReaction({
                            fieldId: 'worker-dispute-title',
                            state: check.agnesState,
                            message: check.message,
                          });
                        } else {
                          hoverCtx?.clearValidationReaction('worker-dispute-title');
                        }
                      }}
                      onBlur={() => hoverCtx?.clearValidationReaction('worker-dispute-title')}
                      className="w-full min-h-[46px] bb-glass-light-input rounded-xl px-3.5 text-sm placeholder:text-zinc-400"
                    />
                    <textarea
                      required
                      rows={3}
                      maxLength={1500}
                      placeholder="Describe dates worked, shift hours, and what happened..."
                      value={disputeDesc}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDisputeDesc(val);
                        const check = validateBoundedText(val, 'Dispute details', 5, 1500);
                        if (check.message) {
                          hoverCtx?.setValidationReaction({
                            fieldId: 'worker-dispute-desc',
                            state: check.agnesState,
                            message: check.message,
                          });
                        } else {
                          hoverCtx?.clearValidationReaction('worker-dispute-desc');
                        }
                      }}
                      onBlur={() => hoverCtx?.clearValidationReaction('worker-dispute-desc')}
                      className="w-full bb-glass-light-input rounded-xl p-3.5 text-sm placeholder:text-zinc-400"
                    />
                    <button
                      type="submit"
                      disabled={submittingDispute}
                      className="min-h-[48px] px-5 bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
                    >
                      {submittingDispute ? 'Submitting...' : 'Submit Dispute'}
                    </button>
                  </form>

                  <div className="p-6 rounded-2xl bb-glass-light space-y-4">
                    <h3 className="font-display text-lg font-bold text-zinc-950">Your Disputes</h3>
                    {scopedDisputes.length === 0 ? (
                      <p className="text-sm text-zinc-500">No disputes filed.</p>
                    ) : (
                      <div className="space-y-4">
                        {scopedDisputes.map((d) => (
                          <div
                            key={d.id}
                            className="p-4 rounded-xl bg-white border border-[#101015]/[0.09] space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-sm text-zinc-950">{d.title}</span>
                              <StatusText status={d.status} theme="light" />
                            </div>
                            <p className="text-xs text-zinc-600">{d.description}</p>
                            <div className="text-xs font-mono text-zinc-700 tabular-nums">
                              {d.category} · Disputed: ₹
                              {d.disputedAmountInr.toLocaleString('en-IN')}
                            </div>
                            {d.agnesSummary && (
                              <div className="p-3 rounded-xl bg-[#F3F1EC] border border-red-200 text-xs space-y-1">
                                <div className="font-bold text-[#6D28D9]">
                                  Agnes Neutral Summary
                                </div>
                                <p className="text-zinc-700">{d.agnesSummary}</p>
                                {d.agnesRecommendation && (
                                  <p className="text-zinc-600">
                                    Recommendation: {d.agnesRecommendation}
                                  </p>
                                )}
                              </div>
                            )}
                            {d.status !== 'Resolved' && !d.agnesSummary && (
                              <button
                                type="button"
                                disabled={mediatingId === d.id}
                                onClick={() => handleRequestAgnesMediation(d)}
                                className="min-h-[40px] px-3.5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-800 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Shield className="w-3.5 h-3.5" />
                                <span>
                                  {mediatingId === d.id
                                    ? 'Agnes Mediating...'
                                    : 'Request Agnes Neutral Mediation'}
                                </span>
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Notifications */}
                <div className="lg:col-span-5 p-6 rounded-2xl bb-glass-light space-y-4 h-fit">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-lg font-bold text-zinc-950">Notifications</h3>
                    <span className="text-xs font-mono text-zinc-600 tabular-nums">
                      {unreadCount} unread
                    </span>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-sm text-zinc-500">No notifications yet.</p>
                  ) : (
                    <div className="divide-y divide-zinc-900/[0.08]">
                      {notifications.map((n) => (
                        <div key={n.id} className="py-3.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-zinc-950">{n.title}</span>
                            {!n.read && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await markNotificationRead(n.id);
                                  await loadData();
                                }}
                                className="text-xs font-semibold text-red-700 hover:text-red-800 cursor-pointer"
                              >
                                Mark read
                              </button>
                            )}
                          </div>
                          <p className="text-xs text-zinc-600">{n.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB 5: FEEDBACK INTELLIGENCE & RATING-DRIVEN MASCOT MOOD */}
            {tab === 'feedback' && (
              <motion.div
                key="worker-feedback"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: BB_EASE }}
              >
                <FeedbackDashboardPanel
                  uid={uid}
                  authorName={
                    isDihadiPersona
                      ? primaryAssignment?.workerName || personaProfile.sampleName
                      : account?.displayName || personaProfile.sampleName
                  }
                  authorRole="worker"
                  authorPersona={isDihadiPersona ? 'dihadi_worker' : 'skilled_worker'}
                  projects={assignments.map((a) => ({
                    id: a.projectId,
                    name: a.projectName,
                    siteCode: a.trade.slice(0, 12),
                  }))}
                  entries={feedbackEntries}
                  onSubmitted={loadData}
                  theme="light"
                />
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </main>

      {/* Mobile-First Bright Bottom Tab Bar */}
      <nav
        aria-label="Worker navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#FAF9F6]/94 backdrop-blur-xl border-t border-zinc-900/10"
      >
        <div className="grid grid-cols-5 h-16">
          {[
            { id: 'today' as const, label: 'Today', icon: CalendarCheck },
            { id: 'wages' as const, label: 'Wages', icon: CreditCard },
            { id: 'verify' as const, label: 'Verify', icon: ShieldCheck },
            { id: 'disputes' as const, label: 'Alerts', icon: Bell },
            { id: 'feedback' as const, label: 'Rate', icon: Star },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors cursor-pointer ${
                  active ? 'text-red-700 font-semibold' : 'text-zinc-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px]">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {!agnesOpen && (
        <AgnesFloatingCompanion
          state={agnesSystemState}
          theme="light"
          role="worker"
          activeSection={tab}
          greetingText="Need help checking your wages, 6-digit attendance OTP, or raising a dispute?"
          alertText={workerAgnesAlert}
          onOpen={() => setAgnesOpen(true)}
          bottomOffsetClass="bottom-20 lg:bottom-6"
        />
      )}

      <AgnesDrawer
        open={agnesOpen}
        onClose={() => setAgnesOpen(false)}
        role="worker"
        uid={uid}
        userName={account?.displayName || 'Worker'}
        contextSummary={agnesContext}
        systemState={agnesSystemState}
        onAuditSaved={() => void loadData()}
        theme="light"
      />
    </div>
  );
}
