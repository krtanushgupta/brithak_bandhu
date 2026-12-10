import { useEffect, useId, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, CheckCircle2, Info, X } from 'lucide-react';
import { AgnesMascot } from './CharacterRenderer';
import { AGNES_EASE } from './AnimationController';
import { useAgnesHoverContext } from './AgnesHoverContext';
import type { AgnesState, AgnesTheme } from './types';
import type { AccountRole } from '../../types';

interface ContextualTip {
  id: string;
  heading: string;
  summary: string;
  bullets: string[];
}

function getContextualTip(role: AccountRole | 'guest', activeSection: string): ContextualTip {
  const key = `${role}:${activeSection}`;

  const map: Record<string, ContextualTip> = {
    'guest:landing': {
      id: 'guest:landing',
      heading: 'Welcome to Bhritak Bandhu',
      summary:
        'Explore how Builders, Contractors, and Workers share verified attendance, transparent wages, and structured dispute resolution.',
      bullets: [
        'Use Google Sign-In or verified Phone OTP (+91 E.164 format) to enter your role workspace.',
        'Switch the Visual Era bar anytime — it changes presentation only and never touches your data.',
      ],
    },
    'guest:onboarding': {
      id: 'guest:onboarding',
      heading: 'Registration & SMS OTP Checklist',
      summary:
        'Complete your profile carefully — your role determines which dashboard and Firestore permissions apply.',
      bullets: [
        'Enter your mobile number in international format (e.g. +919876543210) to receive the 6-digit Twilio Verify OTP.',
        'Personal phone and email stay isolated in your owner-only private vault.',
      ],
    },
    'worker:today': {
      id: 'worker:today',
      heading: 'Daily Attendance & 6-Digit OTP',
      summary:
        'Only enter an attendance OTP when you are physically at the site and your contractor has initiated today’s shift check.',
      bullets: [
        'Codes are single-use and expire automatically after a short window.',
        'Once verified and locked, your attendance record cannot be altered by a contractor.',
      ],
    },
    'worker:wages': {
      id: 'worker:wages',
      heading: 'Wages & Payment Receipts',
      summary:
        'Every finalized payment displays a verified server reference and receipt history.',
      bullets: [
        'Successful payments are immutable in Firestore so your payout record stays protected.',
        'If a wage amount looks wrong, raise a structured dispute from the Disputes tab.',
      ],
    },
    'worker:verify': {
      id: 'worker:verify',
      heading: 'Masked Identity Verification',
      summary:
        'Bhritak Bandhu never stores raw Aadhaar numbers or raw OTP codes in Firestore.',
      bullets: [
        'Only the last 4 digits (maskedLast4) are saved for identity confirmation.',
        'Double-check your 4-digit suffix before submitting so verification completes cleanly.',
      ],
    },
    'worker:disputes': {
      id: 'worker:disputes',
      heading: 'Raising a Fair Dispute',
      summary:
        'Describe the exact shift date, project, or wage difference clearly so your Contractor and Builder can review it.',
      bullets: [
        'Disputes remain visible to authorized participants until resolved.',
        'Agnes can summarize your records for you, while humans make the final decision.',
      ],
    },
    'contractor:overview': {
      id: 'contractor:overview',
      heading: 'Site Command Overview',
      summary:
        'Track active Builder assignments, verified shifts, and wage settlement health from one desk.',
      bullets: [
        'Accept Builder assignments before onboarding workers to a site.',
        'Open the full Agnes Drawer anytime to run an authorized moderation scan.',
      ],
    },
    'contractor:workforce': {
      id: 'contractor:workforce',
      heading: 'Workforce Onboarding Tips',
      summary:
        'Assign verified workers to active sites and confirm daily wage rates transparently upfront.',
      bullets: [
        'Workers keep ownership of their private contact details at all times.',
        'Check each worker’s verification status before scheduling shift OTPs.',
      ],
    },
    'contractor:attendance': {
      id: 'contractor:attendance',
      heading: 'Attendance OTP Controls',
      summary:
        'Generate single-use 6-digit SMS OTPs bound to a specific worker, project, and shift date.',
      bullets: [
        'Resending an Attendance OTP immediately supersedes any prior unused code for that shift.',
        'Verified shifts lock automatically to protect both crew and contractor audits.',
      ],
    },
    'contractor:payments': {
      id: 'contractor:payments',
      heading: 'Razorpay Wage Disbursements',
      summary:
        'Payments reconcile through backend signature verification before marking as Successful.',
      bullets: [
        'Completed payouts cannot be edited or deleted once finalized.',
        'Check failed or pending orders before initiating a retry to avoid duplicates.',
      ],
    },
    'contractor:disputes': {
      id: 'contractor:disputes',
      heading: 'Responding to Crew Disputes',
      summary:
        'Review worker-submitted dates and payment receipts before recording your response.',
      bullets: [
        'Agnes can surface contradictions across your authorized records for human review.',
        'Escalated cases remain visible to the site Builder for neutral oversight.',
      ],
    },
    'builder:overview': {
      id: 'builder:overview',
      heading: 'Builder Portfolio Oversight',
      summary:
        'Monitor project progress, contractor compliance, and wage payment transparency across your sites.',
      bullets: [
        'Click any project to review assigned contractors and verified attendance.',
        'Use Agnes Moderation Audit to scan your authorized records for discrepancies.',
      ],
    },
    'builder:projects': {
      id: 'builder:projects',
      heading: 'Project & Site Registry',
      summary:
        'Define site location, daily wage benchmarks, and authorized contractors cleanly when creating a project.',
      bullets: [
        'Sample site CR-HTB-26 can be bootstrapped for testing when your workspace is empty.',
        'Contractors can only log attendance on projects explicitly assigned to them.',
      ],
    },
    'builder:audit': {
      id: 'builder:audit',
      heading: 'Audit Trail & Agnes Logs',
      summary:
        'Audit entries in /agnesAuditLogs and /paymentEvents are append-only and cannot be deleted.',
      bullets: [
        'Agnes flags discrepancies for human inspection — never makes automated wage rulings.',
        'Review high-risk items directly alongside contractor work submissions.',
      ],
    },
    'builder:payments': {
      id: 'builder:payments',
      heading: 'Wage Compliance & Payout Review',
      summary:
        'Verify that completed attendance aligns with server-reconciled Razorpay wage settlements.',
      bullets: [
        'Finalized payment receipts are immutable for compliance reporting.',
        'Flag anomalies early so contractors resolve unpaid shifts before site handover.',
      ],
    },
    'builder:disputes': {
      id: 'builder:disputes',
      heading: 'Neutral Dispute Mediation',
      summary:
        'Compare locked attendance logs, work logs, and Razorpay receipts before closing a dispute.',
      bullets: [
        'Both worker and contractor see the documented resolution status.',
        'Open Agnes Chat to summarize your authorized dispute context without revealing third-party PII.',
      ],
    },
    'builder:feedback': {
      id: 'builder:feedback',
      heading: 'Site Sentiment & Feedback Intelligence',
      summary:
        'Review persisted site ratings across wage fairness, safety, OTP check-ins, and Agnes helpfulness.',
      bullets: [
        'Agnes updates her mascot mood automatically based on real Firestore rating averages.',
        'Low scores (< 3.0) surface attention alerts for human follow-up.',
      ],
    },
    'contractor:feedback': {
      id: 'contractor:feedback',
      heading: 'Crew & Site Feedback Pulse',
      summary:
        'Log operational feedback and monitor how site coordination, OTP speed, and wage fairness are rated.',
      bullets: [
        'Every rating persists directly in Firestore under owner-scoped rules.',
        'Agnes reflects live rating health through her expression and mood indicator.',
      ],
    },
    'worker:feedback': {
      id: 'worker:feedback',
      heading: 'Share Your Honest Site Feedback',
      summary:
        'Rate wage fairness, site safety, shift OTP ease, and Agnes guidance — every submission is saved safely.',
      bullets: [
        'Choose 1 to 5 stars and add a short note in plain language.',
        'Agnes reacts to site sentiment so low ratings are flagged for attention.',
      ],
    },
  };

  return (
    map[key] || {
      id: key,
      heading: 'Agnes Contextual Site Guide',
      summary:
        'I explain attendance OTP checks, masked identity verification, wage records, and disputes for your current view.',
      bullets: [
        'I only read records you are already authorized to view.',
        'Final decisions on wages, attendance, and disputes always remain with humans.',
      ],
    }
  );
}

const DISMISSED_STORAGE_KEY = 'bb_agnes_dismissed_tips_v1';

function loadDismissedTipIds(): Set<string> {
  try {
    const raw = window.sessionStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissedTipIds(ids: Set<string>) {
  try {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore restricted frame storage errors
  }
}

interface AgnesFloatingCompanionProps {
  state: AgnesState;
  theme?: AgnesTheme;
  role?: AccountRole | 'guest';
  activeSection?: string;
  greetingText: string;
  alertText?: string | null;
  onOpen?: () => void;
  drawerActionLabel?: string;
  bottomOffsetClass?: string;
}

/**
 * Persistent, accessible contextual Agnes Worksite Guide.
 * Integrates directly with the existing Agnes mascot and AgnesDrawer — never creates a competing assistant.
 * Provides role- and tab-aware guidance, persistent tip dismissal, Escape-key closing, and reduced-motion support.
 */
export function AgnesFloatingCompanion({
  state,
  theme = 'dark',
  role = 'guest',
  activeSection = 'landing',
  greetingText,
  alertText,
  onOpen,
  drawerActionLabel,
  bottomOffsetClass = 'bottom-20 lg:bottom-6',
}: AgnesFloatingCompanionProps) {
  const prefersReduced = useReducedMotion();
  const popoverId = useId();
  const hoverCtx = useAgnesHoverContext();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [initialGreeting, setInitialGreeting] = useState(true);
  const [dismissedTips, setDismissedTips] = useState<Set<string>>(() => loadDismissedTipIds());

  const tip = useMemo(() => getContextualTip(role, activeSection), [role, activeSection]);
  const isTipDismissed = dismissedTips.has(tip.id);

  const liveHover = hoverCtx?.hoverExplanation ?? null;
  const liveValidation = hoverCtx?.validationReaction ?? null;

  useEffect(() => {
    const timer = window.setTimeout(() => setInitialGreeting(false), 3200);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!popoverOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [popoverOpen]);

  const handleDismissCurrentTip = () => {
    const next = new Set(dismissedTips);
    next.add(tip.id);
    setDismissedTips(next);
    saveDismissedTipIds(next);
    setPopoverOpen(false);
  };

  // Priority: live smart validation reaction > live contextual hover > explicit system state > greeting
  const effectiveState: AgnesState =
    liveValidation && liveValidation.state !== 'idle'
      ? liveValidation.state
      : liveHover?.state
        ? liveHover.state
        : state;

  const displayState: AgnesState =
    effectiveState === 'idle' && (initialGreeting || popoverOpen) ? 'greeting' : effectiveState;

  const activeToastMessage =
    alertText || (initialGreeting && !isTipDismissed ? greetingText : null);
  const showLiveContextCard = Boolean(!popoverOpen && (liveHover || liveValidation));
  const showMiniToast = Boolean(
    !showLiveContextCard && activeToastMessage && !popoverOpen && !isTipDismissed,
  );

  const isLight = theme === 'light';

  const statusLine = liveHover
    ? 'Explaining'
    : liveValidation
      ? liveValidation.state === 'error'
        ? 'Fix input'
        : liveValidation.state === 'warning'
          ? 'Check value'
          : liveValidation.state === 'success'
            ? 'Looks good'
            : 'Guiding input'
      : state === 'warning'
        ? 'Review advised'
        : state === 'error'
          ? 'Needs attention'
          : state === 'success'
            ? 'Verified'
            : popoverOpen
              ? 'Guide open'
              : 'Site Guide';

  const resolvedDrawerLabel =
    drawerActionLabel ||
    (role === 'guest' ? 'Explore Agnes Capabilities' : 'Open Agnes Chat & Audit');

  return (
    <div
      className={`fixed right-4 sm:right-6 ${bottomOffsetClass} z-40 flex flex-col items-end gap-2.5 pointer-events-none`}
    >
      {/* Contextual Expandable Tip Popover */}
      <AnimatePresence>
        {popoverOpen && (
          <motion.div
            id={popoverId}
            role="dialog"
            aria-label={`Agnes guide: ${tip.heading}`}
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 }}
            transition={{ duration: prefersReduced ? 0.1 : 0.2, ease: AGNES_EASE }}
            className={`pointer-events-auto w-[min(92vw,340px)] rounded-2xl p-4 border shadow-2xl space-y-3 ${
              isLight
                ? 'bg-white border-zinc-900/15 text-zinc-900'
                : 'bb-glass-dark-elevated border-white/[0.15] text-zinc-100'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Info
                  className={`w-4 h-4 shrink-0 ${
                    isLight ? 'text-red-700' : 'text-red-400'
                  }`}
                />
                <div className="min-w-0">
                  <div
                    className={`text-[11px] font-mono uppercase tracking-wider ${
                      isLight ? 'text-red-700' : 'text-red-400'
                    }`}
                  >
                    Agnes · Contextual Guide
                  </div>
                  <h3
                    className={`font-display text-sm font-bold leading-snug ${
                      isLight ? 'text-zinc-950' : 'text-white'
                    }`}
                  >
                    {tip.heading}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPopoverOpen(false)}
                aria-label="Close Agnes tip"
                className={`p-1.5 rounded-lg shrink-0 transition-colors cursor-pointer ${
                  isLight
                    ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
                    : 'text-zinc-400 hover:text-white hover:bg-white/10'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {alertText && (
              <div
                className={`p-2.5 rounded-xl text-xs border ${
                  isLight
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                }`}
              >
                {alertText}
              </div>
            )}

            <p
              className={`text-xs leading-relaxed ${
                isLight ? 'text-zinc-700' : 'text-zinc-300'
              }`}
            >
              {tip.summary}
            </p>

            <ul className="space-y-1.5">
              {tip.bullets.map((item) => (
                <li
                  key={item}
                  className={`flex items-start gap-2 text-xs leading-relaxed ${
                    isLight ? 'text-zinc-600' : 'text-zinc-400'
                  }`}
                >
                  <CheckCircle2
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      isLight ? 'text-emerald-600' : 'text-emerald-400'
                    }`}
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <p
              className={`text-[11px] pt-2 border-t leading-relaxed ${
                isLight
                  ? 'border-zinc-900/10 text-zinc-500'
                  : 'border-white/10 text-zinc-500'
              }`}
            >
              Neutral guide only — never accesses other users&apos; private records or makes
              automated wage, attendance, or dispute decisions.
            </p>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleDismissCurrentTip}
                className={`text-xs px-2.5 py-2 rounded-lg transition-colors cursor-pointer ${
                  isLight
                    ? 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                Dismiss tip
              </button>
              {onOpen && (
                <button
                  type="button"
                  onClick={() => {
                    setPopoverOpen(false);
                    onOpen();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isLight
                      ? 'bg-red-700 hover:bg-red-800 text-white'
                      : 'bg-red-600 hover:bg-red-500 text-white'
                  }`}
                >
                  <span>{resolvedDrawerLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Live System-Wide Hover Explanation or Real-Time Validation Reaction Card */}
      <AnimatePresence mode="wait">
        {showLiveContextCard && (
          <motion.div
            key={liveHover ? `hover-${liveHover.id}` : `val-${liveValidation?.fieldId}`}
            aria-live="polite"
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: prefersReduced ? 0.08 : 0.18, ease: AGNES_EASE }}
            className={`pointer-events-auto max-w-[300px] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xl border ${
              isLight
                ? 'bg-white border-zinc-900/15 text-zinc-900'
                : 'bb-glass-dark-elevated border-white/15 text-zinc-100'
            }`}
          >
            {liveHover ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold text-[10px] font-mono uppercase tracking-wider ${
                      isLight ? 'text-red-700' : 'text-red-400'
                    }`}
                  >
                    Agnes · Hover Guide
                  </span>
                  <span
                    className={`text-[10px] font-mono ${
                      isLight ? 'text-zinc-500' : 'text-zinc-400'
                    }`}
                  >
                    {role === 'guest' ? 'guest' : `${role} · ${activeSection}`}
                  </span>
                </div>
                <div className={`font-semibold ${isLight ? 'text-zinc-950' : 'text-white'}`}>
                  {liveHover.title}
                </div>
                <p className={isLight ? 'text-zinc-600' : 'text-zinc-300'}>{liveHover.detail}</p>
              </div>
            ) : liveValidation ? (
              <div className="space-y-1">
                <span
                  className={`font-semibold block text-[10px] font-mono uppercase tracking-wider ${
                    liveValidation.state === 'error'
                      ? isLight
                        ? 'text-rose-700'
                        : 'text-rose-400'
                      : liveValidation.state === 'warning'
                        ? isLight
                          ? 'text-amber-700'
                          : 'text-amber-300'
                        : liveValidation.state === 'success'
                          ? isLight
                            ? 'text-emerald-700'
                            : 'text-emerald-400'
                          : isLight
                            ? 'text-red-700'
                            : 'text-red-400'
                  }`}
                >
                  Agnes · Smart Check
                </span>
                <p className={isLight ? 'text-zinc-700' : 'text-zinc-200'}>
                  {liveValidation.message}
                </p>
              </div>
            ) : null}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Brief Non-Intrusive Auto-Greeting Bubble (Respects Persistent Dismissal) */}
      <AnimatePresence>
        {showMiniToast && (
          <motion.div
            aria-live="polite"
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReduced ? 0.1 : 0.22, ease: AGNES_EASE }}
            className={`pointer-events-auto max-w-[276px] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xl flex items-start gap-2.5 border ${
              isLight
                ? 'bg-white border-zinc-900/12 text-zinc-900'
                : 'bb-glass-dark-elevated border-white/15 text-zinc-100'
            }`}
          >
            <button
              type="button"
              onClick={() => setPopoverOpen(true)}
              className="text-left flex-1 hover:opacity-90 cursor-pointer"
            >
              <span
                className={`font-semibold block text-[11px] mb-0.5 ${
                  isLight ? 'text-red-700' : 'text-red-400'
                }`}
              >
                Agnes · Site Guide
              </span>
              {activeToastMessage}
            </button>
            <button
              type="button"
              onClick={handleDismissCurrentTip}
              aria-label="Dismiss Agnes note"
              className={`p-1 shrink-0 cursor-pointer ${
                isLight
                  ? 'text-zinc-500 hover:text-zinc-900'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Compact Floating Launcher Button */}
      <motion.button
        type="button"
        onClick={() => setPopoverOpen((prev) => !prev)}
        whileHover={prefersReduced ? undefined : { scale: 1.03 }}
        whileTap={prefersReduced ? undefined : { scale: 0.98 }}
        transition={{ duration: 0.16, ease: AGNES_EASE }}
        aria-expanded={popoverOpen}
        aria-controls={popoverId}
        aria-label={popoverOpen ? 'Close Agnes Worksite Guide' : 'Open Agnes Worksite Guide'}
        className={`pointer-events-auto group relative flex items-center gap-2.5 pl-2.5 pr-4 py-2 rounded-2xl border shadow-[0_14px_34px_rgba(0,0,0,0.28)] transition-colors cursor-pointer min-h-[60px] ${
          isLight
            ? 'bg-white hover:bg-[#FAF9F6] border-zinc-900/15 text-zinc-950'
            : 'bb-glass-dark-elevated hover:border-red-500/45 border-white/15 text-white'
        }`}
      >
        <AgnesMascot state={displayState} size="sm" theme={theme} interactive={false} />
        <div className="text-left pr-1">
          <div className="font-display text-sm font-bold leading-tight">Ask Agnes</div>
          <div
            className={`text-[11px] leading-tight mt-0.5 ${
              state === 'warning'
                ? isLight
                  ? 'text-amber-700'
                  : 'text-amber-300'
                : state === 'error'
                  ? isLight
                    ? 'text-rose-700'
                    : 'text-rose-400'
                  : state === 'success'
                    ? isLight
                      ? 'text-emerald-700'
                      : 'text-emerald-400'
                    : isLight
                      ? 'text-zinc-600'
                      : 'text-zinc-400'
            }`}
          >
            {statusLine}
          </div>
        </div>
      </motion.button>
    </div>
  );
}
