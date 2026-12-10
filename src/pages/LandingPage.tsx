import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  CreditCard,
  HardHat,
  KeyRound,
  Loader2,
  Lock,
  RotateCcw,
  Scale,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useVisualEra } from '../hooks/useVisualEra';
import { PhoneOtpModal } from '../components/PhoneOtpModal';
import { EraSwitcher } from '../components/EraSwitcher';
import { HeroSiteBlueprint } from '../components/HeroSiteBlueprint';
import {
  AgnesFloatingCompanion,
  AgnesMascot,
  AGNES_STATE_META,
  type AgnesState,
} from '../components/agnes';
import {
  BB_EASE,
  DotMatrixSurface,
  GlassAmbientBackdrop,
  MagneticButton,
  ScrollProgressBar,
  ScrollReveal,
} from '../components/ui/MotionPrimitives';

import editorialPaperworkImg from '../assets/images/editorial_site_paperwork_1796747483088.jpg';
import builderSiteImg from '../assets/images/editorial_stakeholder_builder_1796747480212.jpg';
import contractorSiteImg from '../assets/images/role_contractor_site_1796744674833.jpg';
import workerSiteImg from '../assets/images/editorial_stakeholder_worker_1796747483356.jpg';

interface LandingPageProps {
  onReplayIntro: () => void;
}

type RolePreviewKey = 'builder' | 'contractor' | 'worker';

const SECTION_JUMP_LINKS = [
  { href: '#projects', label: 'Projects' },
  { href: '#workforce', label: 'Workforce' },
  { href: '#attendance', label: 'Attendance' },
  { href: '#payments', label: 'Wages & Payments' },
  { href: '#disputes', label: 'Disputes' },
  { href: '#agnes', label: 'Agnes' },
] as const;

const ROLE_PREVIEWS: Record<
  RolePreviewKey,
  {
    title: string;
    themeLabel: string;
    image: string;
    imageAlt: string;
    summary: string;
    capabilities: string[];
    isLightPortal?: boolean;
  }
> = {
  builder: {
    title: 'Builder Workspace',
    themeLabel: 'CODE RED Glassmorphism',
    image: builderSiteImg,
    imageAlt: 'Builder inspecting structural plans at an active construction site',
    summary:
      'Create sites, assign contractors, review verified attendance and work logs, monitor Razorpay wage settlements, and mediate disputes.',
    capabilities: [
      'Register sites with daily wage baselines and authorized contractor assignments',
      'Audit locked attendance shifts alongside append-only payment events',
      'Review escalated disputes and Agnes discrepancy scans with human approval',
    ],
  },
  contractor: {
    title: 'Contractor Workspace',
    themeLabel: 'CODE RED Glassmorphism',
    image: contractorSiteImg,
    imageAlt: 'Contractor coordinating crew operations and attendance at a construction site',
    summary:
      'Accept Builder site assignments, onboard trade workers, run 6-digit SMS Attendance OTP checks, submit work logs, and disburse Razorpay wages.',
    capabilities: [
      'Issue single-use, shift-bound 6-digit SMS Attendance OTPs with rate limits and superseding',
      'Initiate Razorpay wage orders reconciled via server-side signature verification',
      'Respond directly to worker-raised shift or wage disputes with full receipt trails',
    ],
  },
  worker: {
    title: 'Worker Portal',
    themeLabel: 'Bright Mobile-First Light Portal',
    image: workerSiteImg,
    imageAlt: 'Construction worker verifying daily attendance and wages on a mobile phone',
    summary:
      'A bright, high-contrast mobile-first portal with persistent bottom navigation — intentionally protected from dark era styling for daylight readability on site.',
    capabilities: [
      'Confirm daily attendance via 6-digit SMS OTP; verified shifts lock against alteration',
      'Complete masked identity verification (only last 4 digits stored — never raw Aadhaar)',
      'Inspect finalized wage receipts and raise structured disputes whenever records disagree',
    ],
    isLightPortal: true,
  },
};

const AGNES_SHOWCASE_STATES: { state: AgnesState; label: string; context: string }[] = [
  {
    state: 'idle',
    label: 'Idle',
    context: 'Calmly standing by as a neutral worksite guide across authorized tabs.',
  },
  {
    state: 'greeting',
    label: 'Greeting',
    context: 'Welcomes Builders, Contractors, and Workers with role-appropriate checklists.',
  },
  {
    state: 'thinking',
    label: 'Thinking',
    context: 'Inspecting authorized attendance, work submissions, and payment records.',
  },
  {
    state: 'success',
    label: 'Success',
    context: 'Confirms when server checks, OTP verification, or receipt trails align.',
  },
  {
    state: 'warning',
    label: 'Warning',
    context: 'Flags contradictions for human review — never issues automated rulings.',
  },
];

export function LandingPage({ onReplayIntro }: LandingPageProps) {
  const { signInWithGoogle, authError, clearAuthError, configStatus } = useAuth();
  const { era } = useVisualEra();
  const prefersReduced = useReducedMotion();

  const [signingIn, setSigningIn] = useState(false);
  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [roleTab, setRoleTab] = useState<RolePreviewKey>('builder');
  const [agnesPreviewState, setAgnesPreviewState] = useState<AgnesState>('greeting');

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    clearAuthError();
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  const activeRolePreview = ROLE_PREVIEWS[roleTab];
  const activeAgnesMeta = AGNES_STATE_META[agnesPreviewState];
  const activeAgnesShowcase =
    AGNES_SHOWCASE_STATES.find((s) => s.state === agnesPreviewState) ?? AGNES_SHOWCASE_STATES[0];

  const scrollToAgnes = () => {
    const el = document.getElementById('agnes');
    el?.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth' });
  };

  return (
    <div
      data-bb-era={era}
      className="relative min-h-screen bg-[#07070B] text-zinc-100 overflow-x-clip"
    >
      <ScrollProgressBar tone="dark" />
      <GlassAmbientBackdrop theme="dark" />

      {/* 3-Zone Top Bar Contract (Wordmark | 5 Single-Line Nav Links | 1 Primary CTA) */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07070B]/85 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <a
            href="#hero"
            className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Bhritak <span className="text-red-500">Bandhu</span>
          </a>

          <nav
            aria-label="Primary sections"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-300"
          >
            <a href="#projects" className="hover:text-white transition-colors whitespace-nowrap">
              Projects
            </a>
            <a href="#attendance" className="hover:text-white transition-colors whitespace-nowrap">
              Workflow
            </a>
            <a href="#workspaces" className="hover:text-white transition-colors whitespace-nowrap">
              Workspaces
            </a>
            <a href="#agnes" className="hover:text-white transition-colors whitespace-nowrap">
              Agnes
            </a>
            <a href="#security" className="hover:text-white transition-colors whitespace-nowrap">
              Security
            </a>
          </nav>

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={signingIn}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            {signingIn ? 'Signing in...' : 'Enter Platform'}
          </button>
        </div>
      </header>

      <main className="relative z-10">
        {/* THEATRICAL HERO + INTERACTIVE ARCHITECTURAL BLUEPRINT */}
        <section id="hero" className="relative pt-10 pb-12 sm:pt-14 sm:pb-16">
          <div className="max-w-7xl mx-auto px-5 sm:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              {/* Left Column: Direct Value Proposition & Real Auth Entry */}
              <div className="lg:col-span-5 space-y-6">
                <motion.div
                  initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: BB_EASE }}
                  className="space-y-4"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 h-[2px] bg-red-500" aria-hidden="true" />
                    <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-red-400">
                      Construction Workforce &amp; Wage Platform
                    </span>
                  </div>

                  <h1 className="font-display text-[clamp(2.35rem,4.4vw,3.7rem)] font-extrabold tracking-[-0.03em] leading-[1.06] text-white">
                    Verified attendance. Accountable{' '}
                    <span className="bb-crimson-text-gradient">site wages.</span>
                  </h1>

                  <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-xl">
                    Bhritak Bandhu connects Builders, Contractors, and Workers on one transparent
                    ledger — combining 6-digit SMS Attendance OTPs, masked identity verification,
                    server-reconciled Razorpay payouts, and neutral guidance from Agnes.
                  </p>
                </motion.div>

                {authError && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs sm:text-sm text-rose-200 flex items-start justify-between gap-3"
                  >
                    <span>{authError}</span>
                    <button
                      type="button"
                      onClick={clearAuthError}
                      className="text-xs underline text-rose-300 shrink-0 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <MagneticButton
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={signingIn}
                    className="min-h-[48px] px-5 py-3 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-[0_12px_28px_rgba(220,38,38,0.32)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {signingIn ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Connecting Google...</span>
                      </>
                    ) : (
                      <>
                        <span>Continue with Google</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </MagneticButton>

                  <button
                    type="button"
                    onClick={() => {
                      clearAuthError();
                      setPhoneModalOpen(true);
                    }}
                    className="min-h-[48px] px-5 py-3 rounded-xl bb-glass-dark hover:border-white/25 text-zinc-100 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Smartphone className="w-4 h-4 text-red-400" />
                    <span>Sign in with Phone OTP</span>
                  </button>
                </div>

                {/* Role Entry Clarifier & Live Provider Transparency */}
                <div className="pt-2 border-t border-white/10 space-y-2 text-xs text-zinc-400">
                  <p>
                    Sign in once to enter your assigned{' '}
                    <span className="text-zinc-200 font-medium">Builder</span>,{' '}
                    <span className="text-zinc-200 font-medium">Contractor</span>, or{' '}
                    <span className="text-zinc-200 font-medium">Worker</span> dashboard. New
                    accounts complete role selection and Twilio Verify SMS registration.
                  </p>
                  {configStatus && (
                    <p className="font-mono text-[11px] text-zinc-500">
                      Environment check · Twilio Verify:{' '}
                      <span
                        className={
                          configStatus.twilioVerifyConfigured
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }
                      >
                        {configStatus.twilioVerifyConfigured ? 'Configured' : 'Setup required'}
                      </span>{' '}
                      · Razorpay:{' '}
                      <span
                        className={
                          configStatus.razorpayConfigured ? 'text-emerald-400' : 'text-amber-400'
                        }
                      >
                        {configStatus.razorpayConfigured ? 'Configured' : 'Test/setup mode'}
                      </span>{' '}
                      · Agnes AI:{' '}
                      <span
                        className={
                          configStatus.geminiConfigured ? 'text-emerald-400' : 'text-amber-400'
                        }
                      >
                        {configStatus.geminiConfigured ? 'Active' : 'API key required'}
                      </span>
                    </p>
                  )}
                </div>
              </div>

              {/* Right Column: Interactive Construction Blueprint Centerpiece */}
              <motion.div
                initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.08, ease: BB_EASE }}
                className="lg:col-span-7"
              >
                <HeroSiteBlueprint era={era} />
              </motion.div>
            </div>
          </div>
        </section>

        {/* LAYERED SECTION JUMP NAVIGATION + PRESENTATION-ONLY 4-ERA SELECTOR */}
        <section
          aria-label="Section navigation and visual presentation era"
          className="sticky top-16 z-20 border-y border-white/[0.08] bg-[#090A10]/90 backdrop-blur-xl"
        >
          <div className="max-w-7xl mx-auto px-5 sm:px-8 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
              {SECTION_JUMP_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.07] border border-transparent hover:border-white/10 transition-colors whitespace-nowrap shrink-0"
                >
                  {link.label}
                </a>
              ))}
            </div>
            <EraSwitcher showCaption />
          </div>
        </section>

        {/* SECTION 1 & 2: PROJECTS & WORKFORCE */}
        <section id="projects" className="py-16 sm:py-24">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 space-y-12">
            <ScrollReveal className="max-w-2xl space-y-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-red-400">
                01 · Projects &amp; Site Registry
              </span>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                Structured site accountability from day one
              </h2>
              <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
                Every workflow in Bhritak Bandhu starts with an explicit Builder project record and
                scoped contractor assignment — replacing unverified paper muster rolls with a shared
                audit trail.
              </p>
            </ScrollReveal>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <DotMatrixSurface
                theme="dark"
                accent="crimson"
                className="lg:col-span-7 bb-glass-dark rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-red-400">
                      <Building2 className="w-4 h-4" />
                      <span>Builder Project Controls</span>
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500">
                      Sample ID: CR-HTB-26
                    </span>
                  </div>
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-white">
                    Site creation, daily wage benchmarks &amp; contractor assignment
                  </h3>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    Builders create projects with location, expected budget, and standard daily wage
                    rates, then invite or assign contractors. On fresh accounts, an optional sample
                    project (<span className="font-mono text-zinc-200">CR-HTB-26</span>) can be
                    initialized to inspect live workflows safely.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-white/10">
                  <div className="rounded-xl p-3.5 bg-white/[0.03] border border-white/[0.08] space-y-1">
                    <div className="text-xs font-semibold text-white">Owner-Scoped Writes</div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Firestore rules reject project creation if <code className="font-mono">builderId</code> does not match the signed-in Builder UID.
                    </p>
                  </div>
                  <div className="rounded-xl p-3.5 bg-white/[0.03] border border-white/[0.08] space-y-1">
                    <div className="text-xs font-semibold text-white">Server Time Integrity</div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Creation and update timestamps enforce <code className="font-mono">request.time</code> so records cannot be backdated.
                    </p>
                  </div>
                </div>
              </DotMatrixSurface>

              <div
                id="workforce"
                className="lg:col-span-5 bb-glass-dark rounded-2xl overflow-hidden flex flex-col"
              >
                <div className="relative h-52 sm:h-56 overflow-hidden border-b border-white/10">
                  <img
                    src={editorialPaperworkImg}
                    alt="Construction site muster sheets replaced by verified digital records"
                    className="w-full h-full object-cover object-center"
                    loading="lazy"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0D0E15] via-[#0D0E15]/30 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between">
                    <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-200">
                      02 · Workforce &amp; Masked KYC
                    </span>
                    <Users className="w-4 h-4 text-red-400" />
                  </div>
                </div>
                <div className="p-6 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <h3 className="font-display text-lg font-bold text-white">
                      Privacy-first worker onboarding
                    </h3>
                    <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                      Workers verify identity using masked last-4 digits only. Raw Aadhaar numbers,
                      raw OTPs, and unmasked contact details are strictly blocked by Firestore
                      security rules.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium pt-2 border-t border-white/10">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>Personal contact vault readable by owner or admin only</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3, 4 & 5: ATTENDANCE OTP, WAGES & PAYMENTS, DISPUTES */}
        <section id="attendance" className="py-16 sm:py-24 border-t border-white/[0.07]">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 space-y-10">
            <ScrollReveal className="max-w-2xl space-y-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-red-400">
                03 · Attendance, Wages &amp; Disputes
              </span>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                End-to-end verification from check-in to payout
              </h2>
              <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
                Three independently enforced server stages protect both honest workers and
                accountable site teams.
              </p>
            </ScrollReveal>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Attendance OTP */}
              <div className="bb-glass-dark rounded-2xl p-6 space-y-4 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-red-600/15 border border-red-500/30 flex items-center justify-center">
                    <KeyRound className="w-5 h-5 text-red-400" />
                  </div>
                  <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                    Stage 03 · Attendance OTP
                  </div>
                  <h3 className="font-display text-xl font-bold text-white">
                    Shift-bound 6-digit SMS OTP
                  </h3>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    Separate from Twilio Verify login/registration OTP, attendance OTPs are generated
                    server-side and bound to a specific worker, project assignment, and date.
                  </p>
                </div>
                <ul className="space-y-2 pt-4 border-t border-white/10 text-xs text-zinc-300">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Single-use expiry, attempt caps, and rate limits enforced on server</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Verified shifts lock permanently so contractors cannot edit wages later</span>
                  </li>
                </ul>
              </div>

              {/* Wages & Payments */}
              <div
                id="payments"
                className="bb-glass-dark-crimson rounded-2xl p-6 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-red-600/20 border border-red-500/40 flex items-center justify-center">
                    <CreditCard className="w-5 h-5 text-red-300" />
                  </div>
                  <div className="font-mono text-[11px] uppercase tracking-wider text-red-300/80">
                    Stage 04 · Wages &amp; Payments
                  </div>
                  <h3 className="font-display text-xl font-bold text-white">
                    Server-reconciled Razorpay ledger
                  </h3>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    Contractors initiate wage disbursements against verified work. Backend signature
                    verification confirms payment completion before updating Firestore.
                  </p>
                </div>
                <ul className="space-y-2 pt-4 border-t border-white/15 text-xs text-zinc-200">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Finalized Successful and Refunded receipts are immutable</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Every order &amp; webhook event writes to append-only /paymentEvents</span>
                  </li>
                </ul>
              </div>

              {/* Disputes */}
              <div
                id="disputes"
                className="bb-glass-dark rounded-2xl p-6 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                    <Scale className="w-5 h-5 text-amber-400" />
                  </div>
                  <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                    Stage 05 · Disputes
                  </div>
                  <h3 className="font-display text-xl font-bold text-white">
                    Structured human dispute mediation
                  </h3>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    When attendance counts or payouts disagree, Workers submit timestamped disputes
                    visible to their Contractor and site Builder until resolved.
                  </p>
                </div>
                <ul className="space-y-2 pt-4 border-t border-white/10 text-xs text-zinc-300">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Reviewed directly against locked attendance and payment receipts</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Agnes surfaces record contradictions; humans decide outcomes</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* INTERACTIVE ROLE WORKSPACE PREVIEW (CODE RED DARK vs BRIGHT MOBILE WORKER) */}
        <section id="workspaces" className="py-16 sm:py-24 border-t border-white/[0.07]">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-red-400">
                  Three Role-Tailored Workspaces
                </span>
                <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                  Built for site offices and sunlit construction floors
                </h2>
              </div>

              <div
                role="tablist"
                aria-label="Inspect role workspace"
                className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/10 self-start"
              >
                {(
                  [
                    { id: 'builder' as const, label: 'Builder', icon: Building2 },
                    { id: 'contractor' as const, label: 'Contractor', icon: Users },
                    { id: 'worker' as const, label: 'Worker', icon: HardHat },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = roleTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setRoleTab(item.id)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-red-600 text-white'
                          : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className={`rounded-2xl overflow-hidden border transition-colors ${
                activeRolePreview.isLightPortal
                  ? 'bg-[#FAF9F6] text-zinc-900 border-zinc-200'
                  : 'bb-glass-dark-elevated text-zinc-100 border-white/[0.12]'
              }`}
            >
              <div className="grid grid-cols-1 lg:grid-cols-12">
                <div className="lg:col-span-5 relative min-h-[240px] lg:min-h-[340px]">
                  <img
                    src={activeRolePreview.image}
                    alt={activeRolePreview.imageAlt}
                    className="w-full h-full object-cover object-center"
                    loading="lazy"
                  />
                  <div
                    className={`absolute inset-0 ${
                      activeRolePreview.isLightPortal
                        ? 'bg-gradient-to-t from-black/45 via-transparent to-transparent'
                        : 'bg-gradient-to-t from-[#0D0E15]/80 via-transparent to-transparent'
                    }`}
                  />
                  <span className="absolute bottom-4 left-4 px-3 py-1 rounded-lg bg-black/75 backdrop-blur-md text-[11px] font-mono text-white border border-white/15">
                    {activeRolePreview.themeLabel}
                  </span>
                </div>

                <div className="lg:col-span-7 p-6 sm:p-9 flex flex-col justify-between gap-6">
                  <div className="space-y-4">
                    <h3
                      className={`font-display text-2xl sm:text-3xl font-bold ${
                        activeRolePreview.isLightPortal ? 'text-zinc-950' : 'text-white'
                      }`}
                    >
                      {activeRolePreview.title}
                    </h3>
                    <p
                      className={`text-sm sm:text-base leading-relaxed ${
                        activeRolePreview.isLightPortal ? 'text-zinc-700' : 'text-zinc-300'
                      }`}
                    >
                      {activeRolePreview.summary}
                    </p>
                    <ul className="space-y-2.5 pt-2">
                      {activeRolePreview.capabilities.map((cap) => (
                        <li
                          key={cap}
                          className={`flex items-start gap-2.5 text-sm leading-relaxed ${
                            activeRolePreview.isLightPortal ? 'text-zinc-800' : 'text-zinc-200'
                          }`}
                        >
                          <CheckCircle2
                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                              activeRolePreview.isLightPortal
                                ? 'text-emerald-600'
                                : 'text-emerald-400'
                            }`}
                          />
                          <span>{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-current/10">
                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      disabled={signingIn}
                      className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                        activeRolePreview.isLightPortal
                          ? 'bg-red-700 hover:bg-red-800 text-white'
                          : 'bg-red-600 hover:bg-red-500 text-white'
                      }`}
                    >
                      <span>Sign in to {activeRolePreview.title}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhoneModalOpen(true)}
                      className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
                        activeRolePreview.isLightPortal
                          ? 'bg-white border-zinc-300 text-zinc-900 hover:bg-zinc-100'
                          : 'bg-white/[0.04] border-white/15 text-zinc-200 hover:bg-white/[0.08]'
                      }`}
                    >
                      Phone OTP Sign-In
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* AGNES INTERACTIVE WORKSITE GUIDE SECTION */}
        <section id="agnes" className="py-16 sm:py-24 border-t border-white/[0.07]">
          <div className="max-w-7xl mx-auto px-5 sm:px-8">
            <div className="bb-glass-dark-elevated rounded-2xl p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-5 flex flex-col items-center justify-center rounded-2xl bg-[#090A10]/90 border border-white/10 p-6 sm:p-8 space-y-4">
                <AgnesMascot
                  state={agnesPreviewState}
                  size="xl"
                  theme="dark"
                  interactive
                  showStateCaption
                  ariaLabel={`Agnes worksite guide expression preview: ${activeAgnesMeta.label}`}
                />
                <p className="text-xs text-center text-zinc-400 max-w-xs leading-relaxed">
                  {activeAgnesShowcase.context}
                </p>
              </div>

              <div className="lg:col-span-7 space-y-6">
                <div className="space-y-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-red-400">
                    06 · Meet Agnes · Neutral Worksite Guide
                  </span>
                  <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                    Contextual clarity without automated rulings
                  </h2>
                  <p className="text-sm sm:text-base text-zinc-300 leading-relaxed">
                    Agnes accompanies Builders, Contractors, and Workers across attendance, wage
                    reconciliation, verification, and dispute views. She inspects only the records
                    you are authorized to view and logs every moderation scan to an append-only
                    audit trail.
                  </p>
                </div>

                {/* Live Expression Selector */}
                <div className="space-y-2.5">
                  <div className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                    Preview Agnes Expression States
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {AGNES_SHOWCASE_STATES.map((item) => {
                      const active = agnesPreviewState === item.state;
                      return (
                        <button
                          key={item.state}
                          type="button"
                          onClick={() => setAgnesPreviewState(item.state)}
                          className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-red-600 border-red-500 text-white'
                              : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:text-white hover:border-white/25'
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/10 text-xs">
                  <div className="rounded-xl p-3.5 bg-white/[0.03] border border-white/[0.08] space-y-1">
                    <div className="font-semibold text-white">Strict Neutrality</div>
                    <p className="text-zinc-400 leading-relaxed">
                      Agnes never decides wage eligibility, closes disputes automatically, or claims
                      an unexecuted backend action succeeded.
                    </p>
                  </div>
                  <div className="rounded-xl p-3.5 bg-white/[0.03] border border-white/[0.08] space-y-1">
                    <div className="font-semibold text-white">Zero Cross-User Leakage</div>
                    <p className="text-zinc-400 leading-relaxed">
                      Every contextual tip and chat response is scoped strictly to the signed-in
                      user&apos;s authorized role context.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* VERIFIED SECURITY INVARIANTS & HONEST SYSTEM NOTES */}
        <section id="security" className="py-16 sm:py-24 border-t border-white/[0.07]">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 space-y-8">
            <ScrollReveal className="max-w-2xl space-y-3">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-emerald-400">
                Verified Architecture &amp; Data Integrity
              </span>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
                Security enforced in Firestore rules &amp; backend routes
              </h2>
            </ScrollReveal>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[
                {
                  title: 'Role & Privilege Isolation',
                  body: 'Clients cannot self-assign admin privileges or mutate their accountType after registration.',
                },
                {
                  title: 'Private Contact Vault',
                  body: 'Email, phone, and bank references stay under /users/{uid}/private, readable only by owner or admin.',
                },
                {
                  title: 'Zero Raw Aadhaar or OTPs',
                  body: '/verificationRecords enforces hasOnly with maskedLast4 (4 digits) and rejects raw credentials.',
                },
                {
                  title: 'Locked Verified Attendance',
                  body: 'Once attendance is verified via 6-digit SMS OTP and locked, wages and shift types cannot be altered.',
                },
                {
                  title: 'Immutable Payment Ledger',
                  body: 'Finalized Successful or Refunded payments and /paymentEvents cannot be updated or deleted.',
                },
                {
                  title: 'Append-Only Agnes Audit Trail',
                  body: 'All Agnes moderation and vision reviews append to /agnesAuditLogs without edit or delete access.',
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="bb-glass-dark rounded-xl p-5 space-y-2 flex flex-col justify-between"
                >
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{item.title}</span>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{item.body}</p>
                </div>
              ))}
            </div>

            <div className="bb-glass-dark-subtle rounded-xl p-4 sm:p-5 text-xs text-zinc-400 leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p>
                <span className="text-zinc-200 font-semibold">Transparency note:</span> Live SMS
                OTP delivery requires configured Firebase Phone Auth / Twilio Verify credentials,
                live payouts require Razorpay keys, and live Agnes AI replies require a server
                Gemini API key. Sample site <span className="font-mono text-zinc-200">CR-HTB-26</span>{' '}
                is optional demo data for empty workspaces.
              </p>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Launch Workspace
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER */}
      <footer className="relative z-10 border-t border-white/[0.08] py-10">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-zinc-500">
          <div className="space-y-1">
            <div className="font-display text-sm font-bold text-white">
              Bhritak <span className="text-red-500">Bandhu</span>
            </div>
            <p>Verified attendance, transparent site wages, and accountable construction teams.</p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a href="#projects" className="hover:text-zinc-200 transition-colors">
              Projects
            </a>
            <a href="#workspaces" className="hover:text-zinc-200 transition-colors">
              Workspaces
            </a>
            <a href="#agnes" className="hover:text-zinc-200 transition-colors">
              Agnes
            </a>
            <a href="#security" className="hover:text-zinc-200 transition-colors">
              Security
            </a>
            <button
              type="button"
              onClick={onReplayIntro}
              className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Replay intro</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Persistent Contextual Agnes Worksite Guide */}
      <AgnesFloatingCompanion
        state="idle"
        theme="dark"
        role="guest"
        activeSection="landing"
        greetingText="Need a quick tour of Bhritak Bandhu’s OTP attendance, wages, or role portals? Click me for contextual tips."
        onOpen={scrollToAgnes}
        drawerActionLabel="Explore Agnes Guide"
        bottomOffsetClass="bottom-5"
      />

      <PhoneOtpModal open={phoneModalOpen} onClose={() => setPhoneModalOpen(false)} />
    </div>
  );
}
