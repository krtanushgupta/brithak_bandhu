import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  ExternalLink,
  ScanFace,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  SIMULATED_FACE_OUTCOME_META,
  createSimulatedFaceEvent,
  type ShiftWindowLabel,
  type SimulatedFaceOutcome,
  type SimulatedFaceVerificationEvent,
} from '../utils/attendanceIntelligence';
import { useAgnesHoverContext } from './agnes';
import type { AccountRole, AttendanceRecord, NotificationRecord } from '../types';

interface UnifiedNotificationCenterProps {
  theme: 'dark' | 'light';
  role: AccountRole;
  notifications: NotificationRecord[];
  onMarkNotificationRead?: (notificationId: string) => void;
  simulatedFaceEvents: SimulatedFaceVerificationEvent[];
  onSimulatedFaceEventsChange: React.Dispatch<
    React.SetStateAction<SimulatedFaceVerificationEvent[]>
  >;
  attendance?: AttendanceRecord[];
  onReviewAttendance: () => void;
  onNavigateCategory?: (category: NotificationRecord['category']) => void;
}

const DEMO_WORKERS = [
  {
    name: 'Ramesh Kumar Yadav (Demo Worker)',
    category: 'Skilled Worker (Demo)' as const,
    site: 'CodeRED Horizon Tower — Block B',
  },
  {
    name: 'Sunil Paswan (Demo Worker)',
    category: 'Profile-Less Dihadi Worker (Demo)' as const,
    site: 'Metro Depot Phase II — Pier Yard',
  },
  {
    name: 'Imran Ansari (Demo Worker)',
    category: 'Skilled Worker (Demo)' as const,
    site: 'CodeRED Horizon Tower — Block B',
  },
];

const SHIFT_WINDOWS: ShiftWindowLabel[] = [
  'Morning Shift',
  'Evening Shift',
  'Night Shift',
  'Overtime Shift',
];

const OUTCOME_OPTIONS: { id: SimulatedFaceOutcome; shortLabel: string }[] = [
  { id: 'demo_match_successful', shortLabel: 'Demo Match OK' },
  { id: 'no_match_human_review', shortLabel: 'No Match (Human)' },
  { id: 'verification_pending', shortLabel: 'Pending' },
  { id: 'multiple_demo_records', shortLabel: 'Duplicate Demo' },
  { id: 'verification_failed', shortLabel: 'Failed (Retry)' },
  { id: 'manual_review_required', shortLabel: 'Manual Review' },
];

export function UnifiedNotificationCenter({
  theme,
  role,
  notifications,
  onMarkNotificationRead,
  simulatedFaceEvents,
  onSimulatedFaceEventsChange,
  attendance = [],
  onReviewAttendance,
  onNavigateCategory,
}: UnifiedNotificationCenterProps) {
  const isLight = theme === 'light';
  const hoverCtx = useAgnesHoverContext();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'face' | 'ops'>('all');
  const [selectedWorkerIdx, setSelectedWorkerIdx] = useState(0);
  const [selectedShift, setSelectedShift] = useState<ShiftWindowLabel>('Morning Shift');

  const unreadRealCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );
  const unreadSimCount = useMemo(
    () => simulatedFaceEvents.filter((e) => !e.read).length,
    [simulatedFaceEvents],
  );
  const totalUnread = unreadRealCount + unreadSimCount;

  const handleTriggerSimulatedEvent = (outcome: SimulatedFaceOutcome) => {
    const worker = DEMO_WORKERS[selectedWorkerIdx] || DEMO_WORKERS[0];
    const matchingAtt = attendance.find((a) =>
      worker.name.toLowerCase().includes(a.workerName.toLowerCase()),
    );
    const nextEvent = createSimulatedFaceEvent({
      outcome,
      workerName: worker.name,
      workerCategoryLabel: worker.category,
      siteName: matchingAtt?.projectName || worker.site,
      shiftLabel: selectedShift,
      relatedAttendanceId: matchingAtt?.id,
    });

    onSimulatedFaceEventsChange((prev) => [nextEvent, ...prev].slice(0, 25));

    const meta = SIMULATED_FACE_OUTCOME_META[outcome];
    hoverCtx?.setValidationReaction({
      fieldId: 'sim-face-event',
      state:
        meta.tone === 'success'
          ? 'success'
          : meta.tone === 'error'
            ? 'error'
            : meta.tone === 'warning'
              ? 'warning'
              : 'listening',
      message: `[Simulated Demo] ${meta.statusLabel} for ${worker.name} (${selectedShift}). ${meta.attendanceNote}`,
    });
  };

  const handleMarkSimRead = (id: string) => {
    onSimulatedFaceEventsChange((prev) =>
      prev.map((ev) => (ev.id === id ? { ...ev, read: true } : ev)),
    );
  };

  const handleMarkHumanReviewed = (id: string) => {
    onSimulatedFaceEventsChange((prev) =>
      prev.map((ev) => (ev.id === id ? { ...ev, humanReviewed: true, read: true } : ev)),
    );
    hoverCtx?.setValidationReaction({
      fieldId: 'sim-face-reviewed',
      state: 'success',
      message:
        '[Simulated Demo] Human supervisor review logged — worker attendance preserved without automatic absence.',
    });
  };

  const handleMarkAllRead = () => {
    onSimulatedFaceEventsChange((prev) => prev.map((ev) => ({ ...ev, read: true })));
    if (onMarkNotificationRead) {
      notifications.filter((n) => !n.read).forEach((n) => onMarkNotificationRead(n.id));
    }
  };

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return 'Just now';
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        onMouseEnter={() =>
          hoverCtx?.scheduleHoverExplanation({
            id: 'unified-notif-bell',
            title: 'Notification Centre & Simulated Face Check-In',
            detail:
              'Inspect real site alerts alongside the Simulated Face-Verification notification feed (zero camera/biometrics). Judges can trigger synthetic check-in outcomes inside.',
            state: totalUnread > 0 ? 'warning' : 'listening',
          })
        }
        onMouseLeave={() => hoverCtx?.clearHoverExplanation('unified-notif-bell')}
        aria-label={`Open notifications (${totalUnread} unread)`}
        className={`relative min-w-[40px] min-h-[40px] px-2.5 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
          isLight
            ? 'bg-white/85 border-zinc-900/12 text-zinc-700 hover:bg-white hover:text-zinc-950'
            : 'bg-white/[0.05] border-white/[0.11] text-zinc-200 hover:bg-white/[0.1] hover:text-white'
        }`}
      >
        <Bell className="w-4 h-4" />
        <span className="hidden xl:inline">Alerts</span>
        {totalUnread > 0 && (
          <span className="min-w-[18px] h-[18px] px-1 rounded-md bg-red-600 text-white font-mono text-[10px] font-bold inline-flex items-center justify-center">
            {totalUnread > 9 ? '9+' : totalUnread}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            aria-label="Notification and Simulated Face Verification Centre"
            className={`w-full max-w-md h-full flex flex-col border-l shadow-2xl overflow-hidden ${
              isLight
                ? 'bg-[#FAF9F6] border-zinc-900/12 text-zinc-950'
                : 'bg-[#0C0C12] border-white/[0.1] text-zinc-100'
            }`}
          >
            {/* Header */}
            <div
              className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
                isLight ? 'border-zinc-900/10 bg-white' : 'border-white/[0.08] bg-white/[0.02]'
              }`}
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-red-500" />
                  <h2 className="font-display text-base font-bold">
                    Notification &amp; Verification Centre
                  </h2>
                </div>
                <p className={`text-[11px] ${isLight ? 'text-zinc-500' : 'text-zinc-400'}`}>
                  {totalUnread} unread · Role view:{' '}
                  <span className="font-mono uppercase">{role}</span>
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {totalUnread > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className={`text-[11px] px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                      isLight
                        ? 'text-zinc-600 hover:bg-zinc-900/5'
                        : 'text-zinc-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close notification centre"
                  className={`p-1.5 rounded-lg cursor-pointer ${
                    isLight ? 'hover:bg-zinc-900/5 text-zinc-600' : 'hover:bg-white/[0.08] text-zinc-400'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Filter Strip */}
            <div
              className={`px-5 py-2.5 border-b flex items-center gap-1.5 ${
                isLight ? 'border-zinc-900/8 bg-zinc-50/80' : 'border-white/[0.06] bg-white/[0.02]'
              }`}
            >
              {[
                { id: 'all' as const, label: `All (${simulatedFaceEvents.length + notifications.length})` },
                { id: 'face' as const, label: `Simulated Face (${simulatedFaceEvents.length})` },
                { id: 'ops' as const, label: `Site Alerts (${notifications.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter(t.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    filter === t.id
                      ? 'bg-red-600 text-white'
                      : isLight
                        ? 'text-zinc-600 hover:bg-zinc-900/5'
                        : 'text-zinc-400 hover:bg-white/[0.06]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Demo Simulation Controls (Zero Camera, Zero Biometrics) */}
              {filter !== 'ops' && (
                <div
                  className={`p-4 rounded-xl border space-y-3 ${
                    isLight
                      ? 'bg-amber-50/85 border-amber-300/70 text-amber-950'
                      : 'bg-amber-950/20 border-amber-500/30 text-amber-100'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ScanFace className="w-4 h-4 text-amber-500 shrink-0" />
                      <span className="font-display text-xs font-bold uppercase tracking-wider">
                        Demo Simulation Controls · Face Verification
                      </span>
                    </div>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                      SIMULATED
                    </span>
                  </div>
                  <p className={`text-[11px] leading-relaxed ${isLight ? 'text-amber-900' : 'text-amber-200/85'}`}>
                    Synthetic notification workflow only — no camera access, no biometric capture,
                    no facial recognition. Trigger sample outcomes below to test human review flows:
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="Select demo worker for simulation"
                      value={selectedWorkerIdx}
                      onChange={(e) => setSelectedWorkerIdx(Number(e.target.value))}
                      className={`rounded-lg px-2.5 py-1.5 text-xs border ${
                        isLight
                          ? 'bg-white border-amber-300 text-zinc-900'
                          : 'bg-[#14141B] border-white/12 text-white'
                      }`}
                    >
                      {DEMO_WORKERS.map((w, idx) => (
                        <option key={w.name} value={idx}>
                          {w.name.replace(' (Demo Worker)', '')}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Select shift window for simulation"
                      value={selectedShift}
                      onChange={(e) => setSelectedShift(e.target.value as ShiftWindowLabel)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs border ${
                        isLight
                          ? 'bg-white border-amber-300 text-zinc-900'
                          : 'bg-[#14141B] border-white/12 text-white'
                      }`}
                    >
                      {SHIFT_WINDOWS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {OUTCOME_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleTriggerSimulatedEvent(opt.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border text-left transition-colors cursor-pointer ${
                          isLight
                            ? 'bg-white hover:bg-amber-100 border-amber-300/80 text-zinc-900'
                            : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.12] text-zinc-100'
                        }`}
                      >
                        + {opt.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Simulated Face Verification Events */}
              {filter !== 'ops' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3
                      className={`text-xs font-mono uppercase tracking-wider ${
                        isLight ? 'text-zinc-500' : 'text-zinc-400'
                      }`}
                    >
                      Face Verification Events (Simulated Demo)
                    </h3>
                  </div>

                  {simulatedFaceEvents.map((ev) => {
                    const meta = SIMULATED_FACE_OUTCOME_META[ev.outcome];
                    const toneBorder =
                      meta.tone === 'success'
                        ? isLight
                          ? 'border-emerald-300 bg-emerald-50/50'
                          : 'border-emerald-500/30 bg-emerald-950/15'
                        : meta.tone === 'error'
                          ? isLight
                            ? 'border-rose-300 bg-rose-50/60'
                            : 'border-rose-500/35 bg-rose-950/20'
                          : meta.tone === 'warning'
                            ? isLight
                              ? 'border-amber-300 bg-amber-50/60'
                              : 'border-amber-500/30 bg-amber-950/15'
                            : isLight
                              ? 'border-zinc-200 bg-white'
                              : 'border-white/[0.1] bg-white/[0.03]';

                    return (
                      <div
                        key={ev.id}
                        className={`p-3.5 rounded-xl border space-y-2 ${toneBorder} ${
                          !ev.read ? 'ring-1 ring-red-500/35' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-red-600/15 text-red-500 font-semibold">
                                Simulated Event
                              </span>
                              {!ev.read && (
                                <span className="w-2 h-2 rounded-full bg-red-500" aria-label="Unread" />
                              )}
                            </div>
                            <div className="font-display text-sm font-bold leading-snug">
                              Face Verification Event · {ev.statusLabel}
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-mono shrink-0 flex items-center gap-1 ${
                              isLight ? 'text-zinc-500' : 'text-zinc-400'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            {formatTime(ev.timestampIso)}
                          </span>
                        </div>

                        <div
                          className={`text-xs space-y-1 ${
                            isLight ? 'text-zinc-700' : 'text-zinc-300'
                          }`}
                        >
                          <div>
                            <strong>Worker:</strong> {ev.workerName} ·{' '}
                            <span className="text-[11px] opacity-80">{ev.workerCategoryLabel}</span>
                          </div>
                          <div>
                            <strong>Site:</strong> {ev.siteName}
                          </div>
                          <div>
                            <strong>Shift:</strong> {ev.shiftLabel}
                          </div>
                          <div>
                            <strong>Attendance:</strong> {ev.attendanceNote}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              handleMarkSimRead(ev.id);
                              setOpen(false);
                              onReviewAttendance();
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <span>Review Attendance</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>

                          {ev.requiresHumanReview && !ev.humanReviewed && role !== 'worker' && (
                            <button
                              type="button"
                              onClick={() => handleMarkHumanReviewed(ev.id)}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                isLight
                                  ? 'bg-white border-emerald-600/40 text-emerald-800 hover:bg-emerald-50'
                                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Mark Human Reviewed</span>
                            </button>
                          )}

                          {ev.humanReviewed && (
                            <span className="text-[11px] font-semibold text-emerald-500 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Human Review Completed
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Real Firestore Site Notifications */}
              {filter !== 'face' && (
                <div className="space-y-2.5">
                  <h3
                    className={`text-xs font-mono uppercase tracking-wider ${
                      isLight ? 'text-zinc-500' : 'text-zinc-400'
                    }`}
                  >
                    Firestore Site Notifications
                  </h3>
                  {notifications.length === 0 ? (
                    <div
                      className={`p-4 rounded-xl border text-xs ${
                        isLight
                          ? 'bg-white border-zinc-200 text-zinc-500'
                          : 'bg-white/[0.02] border-white/[0.08] text-zinc-400'
                      }`}
                    >
                      No persisted Firestore site notifications yet. Payment, attendance, and
                      dispute updates appear here automatically.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-3.5 rounded-xl border space-y-1.5 ${
                          isLight
                            ? 'bg-white border-zinc-200'
                            : 'bg-white/[0.03] border-white/[0.08]'
                        } ${!n.read ? 'ring-1 ring-red-500/35' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-display text-xs font-bold flex items-center gap-1.5">
                            {n.category === 'Agnes' ? (
                              <Sparkles className="w-3.5 h-3.5 text-red-500" />
                            ) : n.category === 'Dispute' ? (
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-zinc-400" />
                            )}
                            <span>{n.title}</span>
                          </div>
                          <span className="font-mono text-[10px] uppercase opacity-70">
                            {n.category}
                          </span>
                        </div>
                        <p className={`text-xs ${isLight ? 'text-zinc-600' : 'text-zinc-400'}`}>
                          {n.body}
                        </p>
                        <div className="flex items-center gap-3 pt-1">
                          {onNavigateCategory && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!n.read && onMarkNotificationRead) {
                                  onMarkNotificationRead(n.id);
                                }
                                setOpen(false);
                                onNavigateCategory(n.category);
                              }}
                              className="text-[11px] font-semibold text-red-500 hover:underline cursor-pointer"
                            >
                              Open {n.category}
                            </button>
                          )}
                          {!n.read && onMarkNotificationRead && (
                            <button
                              type="button"
                              onClick={() => onMarkNotificationRead(n.id)}
                              className={`text-[11px] cursor-pointer ${
                                isLight ? 'text-zinc-500 hover:text-zinc-900' : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
