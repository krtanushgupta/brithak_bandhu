import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  Building2,
  CreditCard,
  HardHat,
  KeyRound,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { BB_EASE } from './ui/MotionPrimitives';

export interface BlueprintStage {
  id: 'projects' | 'workforce' | 'attendance' | 'payments' | 'disputes' | 'agnes';
  code: string;
  label: string;
  roles: string;
  sectionHref: string;
  summary: string;
  securityRule: string;
  x: number;
  y: number;
  icon: typeof Building2;
}

const BLUEPRINT_STAGES: BlueprintStage[] = [
  {
    id: 'projects',
    code: '01',
    label: 'Projects',
    roles: 'Builder · Contractor',
    sectionHref: '#projects',
    summary:
      'Builders register active construction sites, define daily wage benchmarks, and assign contractors to authorized scopes.',
    securityRule: 'Projects enforce owner-matched builderId and server timestamp integrity.',
    x: 92,
    y: 78,
    icon: Building2,
  },
  {
    id: 'workforce',
    code: '02',
    label: 'Workforce',
    roles: 'Contractor · Worker',
    sectionHref: '#workforce',
    summary:
      'Contractors onboard trade crews while workers complete masked identity verification without storing raw Aadhaar numbers.',
    securityRule: 'Firestore permits only maskedLast4 (4 digits) and owner-isolated private PII.',
    x: 280,
    y: 78,
    icon: HardHat,
  },
  {
    id: 'attendance',
    code: '03',
    label: 'Attendance OTP',
    roles: 'Contractor · Worker',
    sectionHref: '#attendance',
    summary:
      'Single-use 6-digit SMS OTPs confirm physical site presence per shift, with server-enforced expiry and attempt limits.',
    securityRule: 'Verified attendance records lock permanently against retroactive wage edits.',
    x: 468,
    y: 78,
    icon: KeyRound,
  },
  {
    id: 'payments',
    code: '04',
    label: 'Wages & Payments',
    roles: 'Contractor · Builder · Worker',
    sectionHref: '#payments',
    summary:
      'Razorpay orders reconcile server-side through cryptographic signature checks before recording immutable payment receipts.',
    securityRule: 'Finalized Successful/Refunded payments and /paymentEvents are append-only.',
    x: 468,
    y: 212,
    icon: CreditCard,
  },
  {
    id: 'disputes',
    code: '05',
    label: 'Disputes',
    roles: 'Worker · Contractor · Builder',
    sectionHref: '#disputes',
    summary:
      'Workers raise structured shift or wage disputes tied to real project records so Contractors and Builders resolve them openly.',
    securityRule: 'Scoped queries keep dispute visibility limited strictly to authorized participants.',
    x: 280,
    y: 212,
    icon: Scale,
  },
  {
    id: 'agnes',
    code: '06',
    label: 'Agnes Guide',
    roles: 'All Authorized Roles',
    sectionHref: '#agnes',
    summary:
      'Neutral worksite assistant providing role-scoped record explanations, discrepancy flags, and Vision photo review assist.',
    securityRule: 'Audit entries in /agnesAuditLogs are append-only; humans retain final authority.',
    x: 92,
    y: 212,
    icon: ShieldCheck,
  },
];

interface HeroSiteBlueprintProps {
  era?: string;
}

/**
 * Interactive Architectural Site Blueprint & Construction Workflow Emblem.
 * Replaces static stock imagery as the focal centerpiece of the Bhritak Bandhu hero.
 * Zero invented metrics, zero casino motifs, full keyboard accessibility & reduced-motion support.
 */
export function HeroSiteBlueprint({ era = 'current' }: HeroSiteBlueprintProps) {
  const prefersReduced = useReducedMotion();
  const [selectedId, setSelectedId] = useState<BlueprintStage['id']>('attendance');

  const activeStage =
    BLUEPRINT_STAGES.find((stage) => stage.id === selectedId) ?? BLUEPRINT_STAGES[0];
  const ActiveIcon = activeStage.icon;
  const activeIdx = BLUEPRINT_STAGES.findIndex((s) => s.id === activeStage.id);

  const lineAccent = era === '2077' ? '#22D3EE' : era === '1999' ? '#F59E0B' : '#EF4444';
  const secondaryAccent = era === '2077' ? '#F43F5E' : '#10B981';

  return (
    <div className="bb-glass-dark-elevated rounded-2xl p-4 sm:p-6 space-y-5 relative overflow-hidden">
      {/* Blueprint Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: lineAccent }}
            aria-hidden="true"
          />
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-300 truncate">
            Site Ledger Blueprint · Sample Site CR-HTB-26
          </span>
        </div>
        <span className="font-mono text-[11px] text-zinc-400">
          Stage {activeStage.code} / 06
        </span>
      </div>

      {/* Interactive SVG Architectural Site Map */}
      <div className="relative rounded-xl border border-white/10 bg-[#090A10]/90 overflow-hidden p-3 sm:p-4">
        <svg
          viewBox="0 0 560 290"
          className="w-full h-auto block select-none"
          role="img"
          aria-label="Interactive Bhritak Bandhu construction site workflow blueprint"
        >
          <defs>
            <pattern id="bb-grid-minor" width="20" height="20" patternUnits="userSpaceOnUse">
              <path
                d="M 20 0 L 0 0 0 20"
                fill="none"
                stroke="rgba(255,255,255,0.045)"
                strokeWidth="0.7"
              />
            </pattern>
            <pattern id="bb-grid-major" width="100" height="100" patternUnits="userSpaceOnUse">
              <rect width="100" height="100" fill="url(#bb-grid-minor)" />
              <path
                d="M 100 0 L 0 0 0 100"
                fill="none"
                stroke="rgba(255,255,255,0.09)"
                strokeWidth="1"
              />
            </pattern>
            <linearGradient id="bb-flow-grad" x1="0" y1="0" x2="560" y2="290" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={lineAccent} />
              <stop offset="100%" stopColor={secondaryAccent} />
            </linearGradient>
          </defs>

          {/* Architectural Grid Backdrop */}
          <rect x="0" y="0" width="560" height="290" fill="url(#bb-grid-major)" />

          {/* Architectural Structural Elevation Silhouette (Subtle Tower & Crane Framing) */}
          <g opacity="0.22" stroke="#94A3B8" strokeWidth="1" fill="none">
            <rect x="28" y="24" width="504" height="242" rx="8" strokeDasharray="4 4" />
            <line x1="28" y1="145" x2="532" y2="145" strokeDasharray="2 6" />
            <line x1="186" y1="24" x2="186" y2="266" strokeDasharray="2 6" />
            <line x1="374" y1="24" x2="374" y2="266" strokeDasharray="2 6" />
          </g>

          {/* Structural Workflow Conduit Path */}
          <path
            d="M 92 78 L 280 78 L 468 78 L 468 212 L 280 212 L 92 212 L 92 78"
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />

          {/* Active Highlighted Segment */}
          <motion.path
            d="M 92 78 L 280 78 L 468 78 L 468 212 L 280 212 L 92 212"
            fill="none"
            stroke="url(#bb-flow-grad)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{
              pathLength: Math.max(0.16, (activeIdx + 1) / BLUEPRINT_STAGES.length),
            }}
            transition={{ duration: prefersReduced ? 0 : 0.45, ease: BB_EASE }}
          />

          {/* Subtle Moving Verification Pulse along Conduit (Disabled for Reduced Motion) */}
          {!prefersReduced && (
            <motion.circle
              r="4"
              fill={lineAccent}
              animate={{
                cx: [92, 280, 468, 468, 280, 92],
                cy: [78, 78, 78, 212, 212, 212],
              }}
              transition={{
                duration: 9,
                repeat: Infinity,
                ease: 'linear',
              }}
              opacity="0.85"
            />
          )}

          {/* Blueprint Stage Nodes */}
          {BLUEPRINT_STAGES.map((stage) => {
            const isSelected = stage.id === activeStage.id;
            return (
              <g
                key={stage.id}
                onClick={() => setSelectedId(stage.id)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${stage.label}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(stage.id);
                  }
                }}
              >
                {isSelected && (
                  <circle
                    cx={stage.x}
                    cy={stage.y}
                    r="30"
                    fill={lineAccent}
                    fillOpacity="0.16"
                    stroke={lineAccent}
                    strokeOpacity="0.45"
                    strokeWidth="1.2"
                  />
                )}
                <circle
                  cx={stage.x}
                  cy={stage.y}
                  r="20"
                  fill={isSelected ? '#141520' : '#0E0F17'}
                  stroke={isSelected ? lineAccent : 'rgba(255,255,255,0.28)'}
                  strokeWidth={isSelected ? '2.2' : '1.4'}
                />
                <text
                  x={stage.x}
                  y={stage.y + 4}
                  textAnchor="middle"
                  fill={isSelected ? '#FFFFFF' : '#A1A1AA'}
                  fontSize="11"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  {stage.code}
                </text>
                <text
                  x={stage.x}
                  y={stage.y + 38}
                  textAnchor="middle"
                  fill={isSelected ? '#FFFFFF' : '#D4D4D8'}
                  fontSize="11.5"
                  fontFamily="DM Sans, sans-serif"
                  fontWeight={isSelected ? '700' : '500'}
                >
                  {stage.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Accessible Stage Selector Bar */}
      <div
        role="tablist"
        aria-label="Bhritak Bandhu workflow stages"
        className="grid grid-cols-2 sm:grid-cols-3 gap-2"
      >
        {BLUEPRINT_STAGES.map((stage) => {
          const active = stage.id === activeStage.id;
          return (
            <button
              key={stage.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedId(stage.id)}
              className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                active
                  ? 'bb-glass-dark-crimson text-white'
                  : 'bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/20'
              }`}
            >
              <span className="text-xs font-semibold truncate">{stage.label}</span>
              <span className="font-mono text-[10px] opacity-75 shrink-0">{stage.code}</span>
            </button>
          );
        })}
      </div>

      {/* Live Selected Stage Architectural Brief */}
      <div className="rounded-xl p-4 bg-white/[0.03] border border-white/10 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-red-600/15 border border-red-500/30 flex items-center justify-center shrink-0">
              <ActiveIcon className="w-4 h-4 text-red-400" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold text-white leading-tight">
                {activeStage.label}
              </h3>
              <p className="text-[11px] font-mono text-zinc-400">{activeStage.roles}</p>
            </div>
          </div>
          <a
            href={activeStage.sectionHref}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-400 hover:text-red-300 transition-colors whitespace-nowrap"
          >
            <span>Inspect section</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </a>
        </div>
        <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">{activeStage.summary}</p>
        <p className="text-[11px] text-emerald-400/95 font-mono leading-relaxed pt-1 border-t border-white/[0.08]">
          Security Guarantee: {activeStage.securityRule}
        </p>
      </div>
    </div>
  );
}
