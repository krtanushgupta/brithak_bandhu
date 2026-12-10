import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  ShieldAlert,
  TrendingUp,
  Users,
} from 'lucide-react';
import { StatusText } from './StatusText';
import { AgnesMascot } from './agnes';
import { BB_EASE, DotMatrixSurface } from './ui/MotionPrimitives';
import type {
  AgnesCaseRecord,
  AttendanceRecord,
  DisputeRecord,
  PaymentEvent,
  PaymentRecord,
  ProjectRecord,
  SiteAssignment,
  WorkRecord,
} from '../types';

/* -------------------------------------------------------------------------- */
/* 1. Attendance & Verification Trend Bar Chart (Glassmorphism)               */
/* -------------------------------------------------------------------------- */

interface AttendanceTrendChartProps {
  attendance: AttendanceRecord[];
  title?: string;
  subtitle?: string;
}

export function AttendanceTrendChart({
  attendance,
  title = 'Attendance & Verification Trend',
  subtitle = 'Daily shifts broken down by OTP/Builder verification status',
}: AttendanceTrendChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const series = useMemo(() => {
    const byDate = new Map<
      string,
      { dateKey: string; verified: number; marked: number; flagged: number; wages: number }
    >();

    const today = new Date();
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate(),
      ).padStart(2, '0')}`;
      byDate.set(key, { dateKey: key, verified: 0, marked: 0, flagged: 0, wages: 0 });
    }

    for (const rec of attendance) {
      const existing = byDate.get(rec.dateKey) || {
        dateKey: rec.dateKey,
        verified: 0,
        marked: 0,
        flagged: 0,
        wages: 0,
      };
      if (rec.status === 'Flagged') {
        existing.flagged += 1;
      } else if (rec.status === 'Verified' || rec.status === 'OTP Confirmed' || rec.otpVerified) {
        existing.verified += 1;
      } else {
        existing.marked += 1;
      }
      existing.wages += rec.wageEarnedInr || 0;
      byDate.set(rec.dateKey, existing);
    }

    return Array.from(byDate.values())
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .slice(-7);
  }, [attendance]);

  const maxTotal = Math.max(
    1,
    ...series.map((d) => d.verified + d.marked + d.flagged),
  );

  const activeBar = hoveredIdx !== null ? series[hoveredIdx] : null;
  const totalShifts = attendance.length;
  const verifiedTotal = attendance.filter(
    (a) => a.status === 'Verified' || a.status === 'OTP Confirmed' || a.otpVerified,
  ).length;
  const verificationRate =
    totalShifts > 0 ? Math.round((verifiedTotal / totalShifts) * 100) : 0;

  return (
    <DotMatrixSurface
      theme="dark"
      accent="emerald"
      className="p-6 rounded-2xl bb-glass-dark transition-colors hover:border-white/[0.17]"
    >
      <div className="flex flex-col justify-between gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-white">{title}</h3>
            <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>
          </div>
          <div className="text-right">
            <div className="font-mono text-lg font-bold text-white tabular-nums">
              {verificationRate}%
            </div>
            <div className="text-[11px] text-zinc-400">Verified rate</div>
          </div>
        </div>

        {/* Hover Detail Line (Zero layout shift) */}
        <div className="h-5 flex items-center justify-between text-xs text-zinc-400 border-b border-white/[0.08] pb-2">
          {activeBar ? (
            <>
              <span className="font-mono text-zinc-100">{activeBar.dateKey}</span>
              <span className="font-mono tabular-nums text-zinc-200">
                {activeBar.verified} verified · {activeBar.marked} unverified · {activeBar.flagged}{' '}
                flagged · ₹{activeBar.wages.toLocaleString('en-IN')}
              </span>
            </>
          ) : (
            <>
              <span className="text-zinc-500">Last 7 active days</span>
              <span className="flex items-center gap-3 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-sm bg-emerald-400" />
                  Verified
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-sm bg-zinc-400" />
                  Marked
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-sm bg-rose-500" />
                  Flagged
                </span>
              </span>
            </>
          )}
        </div>

        {attendance.length === 0 ? (
          <div className="h-36 flex items-center justify-center text-xs text-zinc-400 border border-dashed border-white/[0.12] rounded-xl bg-white/[0.015]">
            Record daily shifts to view verification trends across dates.
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-2.5 items-end h-40 pt-2">
            {series.map((item, idx) => {
              const total = item.verified + item.marked + item.flagged;
              const totalPct = total > 0 ? Math.max(12, Math.round((total / maxTotal) * 100)) : 4;
              const verPct = total > 0 ? (item.verified / total) * 100 : 0;
              const markPct = total > 0 ? (item.marked / total) * 100 : 0;
              const flagPct = total > 0 ? (item.flagged / total) * 100 : 0;
              const shortDate = item.dateKey.slice(5);

              return (
                <div
                  key={item.dateKey}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="flex flex-col items-center gap-2 h-full justify-end group cursor-default"
                >
                  <div className="font-mono text-[11px] text-zinc-400 group-hover:text-white transition-colors tabular-nums">
                    {total > 0 ? total : '–'}
                  </div>
                  <div className="w-full max-w-[36px] h-28 bg-white/[0.035] rounded-lg flex flex-col justify-end overflow-hidden border border-white/[0.08] group-hover:border-white/25 transition-colors">
                    {total > 0 ? (
                      <motion.div
                        initial={{ height: 0 }}
                        whileInView={{ height: `${totalPct}%` }}
                        viewport={{ once: true, amount: 0.2 }}
                        transition={{ duration: 0.55, delay: idx * 0.04, ease: BB_EASE }}
                        className="w-full flex flex-col justify-end"
                      >
                        {flagPct > 0 && (
                          <div style={{ height: `${flagPct}%` }} className="w-full bg-rose-500" />
                        )}
                        {markPct > 0 && (
                          <div style={{ height: `${markPct}%` }} className="w-full bg-zinc-400" />
                        )}
                        {verPct > 0 && (
                          <div
                            style={{ height: `${verPct}%` }}
                            className="w-full bg-gradient-to-t from-emerald-700 to-emerald-400"
                          />
                        )}
                      </motion.div>
                    ) : (
                      <div className="w-full h-1 bg-white/[0.08]" />
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-zinc-500 tabular-nums">{shortDate}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DotMatrixSurface>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Workforce Distribution Horizontal Bar Chart (Glassmorphism)             */
/* -------------------------------------------------------------------------- */

export interface WorkforceSlice {
  id: string;
  label: string;
  sublabel: string;
  count: number;
  dailyRunRateInr: number;
}

interface WorkforceDistributionChartProps {
  title: string;
  subtitle: string;
  slices: WorkforceSlice[];
  emptyText: string;
  onSelectSlice?: (id: string) => void;
}

export function WorkforceDistributionChart({
  title,
  subtitle,
  slices,
  emptyText,
  onSelectSlice,
}: WorkforceDistributionChartProps) {
  const maxCount = Math.max(1, ...slices.map((s) => s.count));
  const totalHeadcount = slices.reduce((sum, s) => sum + s.count, 0);

  return (
    <DotMatrixSurface
      theme="dark"
      accent="crimson"
      className="p-6 rounded-2xl bb-glass-dark transition-colors hover:border-white/[0.17]"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-white">{title}</h3>
            <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>
          </div>
          <div className="text-right">
            <div className="font-mono text-lg font-bold text-white tabular-nums">
              {totalHeadcount}
            </div>
            <div className="text-[11px] text-zinc-400">Total assigned</div>
          </div>
        </div>

        {slices.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-400 border border-dashed border-white/[0.12] rounded-xl bg-white/[0.015]">
            {emptyText}
          </div>
        ) : (
          <div className="space-y-3.5 pt-1">
            {slices.slice(0, 6).map((slice, idx) => {
              const widthPct = Math.max(8, Math.round((slice.count / maxCount) * 100));
              const Wrapper = onSelectSlice ? 'button' : 'div';
              return (
                <Wrapper
                  key={slice.id}
                  {...(onSelectSlice
                    ? {
                        type: 'button' as const,
                        onClick: () => onSelectSlice(slice.id),
                      }
                    : {})}
                  className={`w-full text-left space-y-1.5 group ${
                    onSelectSlice ? 'cursor-pointer' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-zinc-100 group-hover:text-red-400 transition-colors truncate block">
                        {slice.label}
                      </span>
                      <span className="text-[11px] text-zinc-400 truncate block">
                        {slice.sublabel}
                      </span>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div className="text-white font-semibold">
                        {slice.count} {slice.count === 1 ? 'worker' : 'workers'}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        ₹{slice.dailyRunRateInr.toLocaleString('en-IN')}/day
                      </div>
                    </div>
                  </div>
                  <div className="h-2 bg-white/[0.07] rounded-full overflow-hidden border border-white/[0.05]">
                    <motion.div
                      initial={{ width: 0 }}
                      whileInView={{ width: `${widthPct}%` }}
                      viewport={{ once: true, amount: 0.2 }}
                      transition={{ duration: 0.6, delay: idx * 0.05, ease: BB_EASE }}
                      className="h-full bg-gradient-to-r from-red-700 via-red-500 to-rose-400 rounded-full"
                    />
                  </div>
                </Wrapper>
              );
            })}
          </div>
        )}
      </div>
    </DotMatrixSurface>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Wage Expenditure & Settlement Summary Ring (Glassmorphism)              */
/* -------------------------------------------------------------------------- */

interface WageExpenditureSummaryProps {
  attendance: AttendanceRecord[];
  payments: PaymentRecord[];
  totalBudgetInr?: number;
  title?: string;
}

export function WageExpenditureSummary({
  attendance,
  payments,
  totalBudgetInr,
  title = 'Wage Expenditure & Settlement',
}: WageExpenditureSummaryProps) {
  const stats = useMemo(() => {
    const accrued = attendance.reduce((s, a) => s + (a.wageEarnedInr || 0), 0);
    const successful = payments
      .filter((p) => p.status === 'Successful')
      .reduce((s, p) => s + (p.amountInr || 0), 0);
    const inFlight = payments
      .filter((p) => p.status === 'Created' || p.status === 'Pending' || p.status === 'Processing')
      .reduce((s, p) => s + (p.amountInr || 0), 0);
    const reviewOrFailed = payments
      .filter((p) => p.status === 'Failed' || p.status === 'Under Review')
      .reduce((s, p) => s + (p.amountInr || 0), 0);
    const unpaidGap = Math.max(0, accrued - successful);
    const denominator = Math.max(1, accrued, successful + inFlight);
    const settledPct = Math.min(100, Math.round((successful / denominator) * 100));
    return { accrued, successful, inFlight, reviewOrFailed, unpaidGap, settledPct };
  }, [attendance, payments]);

  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference - (stats.settledPct / 100) * circumference;

  return (
    <DotMatrixSurface
      theme="dark"
      accent="emerald"
      className="p-6 rounded-2xl bb-glass-dark transition-colors hover:border-white/[0.17]"
    >
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold text-white">{title}</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Verified Razorpay disbursements vs accrued shift payroll
            </p>
          </div>
          <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
        </div>

        <div className="flex items-center gap-6">
          <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
            <svg className="w-24 h-24 -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
              <circle
                cx="48"
                cy="48"
                r={radius}
                fill="none"
                stroke="rgba(255,255,255,0.09)"
                strokeWidth="8"
              />
              <motion.circle
                cx="48"
                cy="48"
                r={radius}
                fill="none"
                stroke={
                  stats.settledPct >= 75
                    ? '#10B981'
                    : stats.settledPct > 0
                      ? '#F59E0B'
                      : '#EF4444'
                }
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={circumference}
                initial={{ strokeDashoffset: circumference }}
                whileInView={{ strokeDashoffset: strokeOffset }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.85, ease: BB_EASE }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-mono text-lg font-bold text-white tabular-nums">
                {stats.settledPct}%
              </span>
              <span className="text-[10px] text-zinc-400">Settled</span>
            </div>
          </div>

          <div className="flex-1 grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="text-zinc-400">Verified Paid</div>
              <div className="font-mono text-sm font-bold text-emerald-400 tabular-nums">
                ₹{stats.successful.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-zinc-400">Accrued Shifts</div>
              <div className="font-mono text-sm font-bold text-white tabular-nums">
                ₹{stats.accrued.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-zinc-400">Pending / Unpaid</div>
              <div className="font-mono text-sm font-semibold text-amber-400 tabular-nums">
                ₹{Math.max(stats.inFlight, stats.unpaidGap).toLocaleString('en-IN')}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-zinc-400">Flagged / Failed</div>
              <div className="font-mono text-sm font-semibold text-red-400 tabular-nums">
                ₹{stats.reviewOrFailed.toLocaleString('en-IN')}
              </div>
            </div>
          </div>
        </div>

        {typeof totalBudgetInr === 'number' && totalBudgetInr > 0 && (
          <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between text-xs">
            <span className="text-zinc-400">Combined Project Budget Allocation</span>
            <span className="font-mono text-zinc-100 font-medium tabular-nums">
              ₹{totalBudgetInr.toLocaleString('en-IN')}
            </span>
          </div>
        )}
      </div>
    </DotMatrixSurface>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Real Chronological Site Activity Timeline (Glassmorphism)               */
/* -------------------------------------------------------------------------- */

export interface ActivityEventItem {
  id: string;
  kind: 'attendance' | 'work' | 'payment' | 'dispute';
  title: string;
  detail: string;
  status: string;
  timestampMs: number;
  targetTab: string;
}

interface SiteActivityTimelineProps {
  attendance: AttendanceRecord[];
  workRecords: WorkRecord[];
  payments: PaymentRecord[];
  paymentEvents: PaymentEvent[];
  disputes: DisputeRecord[];
  onNavigateTab: (tab: string) => void;
}

export function SiteActivityTimeline({
  attendance,
  workRecords,
  payments,
  paymentEvents,
  disputes,
  onNavigateTab,
}: SiteActivityTimelineProps) {
  const events = useMemo(() => {
    const list: ActivityEventItem[] = [];

    for (const a of attendance.slice(0, 8)) {
      list.push({
        id: `att-${a.id}`,
        kind: 'attendance',
        title: `${a.workerName} · ${a.shiftType} (${a.dateKey})`,
        detail: `${a.projectName} · ₹${a.wageEarnedInr.toLocaleString('en-IN')} · ${a.evidenceSource}`,
        status: a.status,
        timestampMs: a.updatedAt?.toMillis() || a.createdAt?.toMillis() || 0,
        targetTab: 'attendance',
      });
    }

    for (const w of workRecords.slice(0, 6)) {
      list.push({
        id: `wrk-${w.id}`,
        kind: 'work',
        title: w.taskTitle,
        detail: `${w.workerName} · ${w.projectName} · ₹${w.agreedWageInr.toLocaleString('en-IN')}`,
        status: w.builderReviewStatus,
        timestampMs: w.updatedAt?.toMillis() || w.createdAt?.toMillis() || 0,
        targetTab: 'audit',
      });
    }

    for (const ev of paymentEvents.slice(0, 6)) {
      list.push({
        id: `pevt-${ev.id}`,
        kind: 'payment',
        title: ev.eventType.replace(/_/g, ' '),
        detail: ev.details,
        status: ev.statusAfter,
        timestampMs: ev.createdAt?.toMillis() || 0,
        targetTab: 'payments',
      });
    }

    if (paymentEvents.length === 0) {
      for (const p of payments.slice(0, 5)) {
        list.push({
          id: `pay-${p.id}`,
          kind: 'payment',
          title: `Wage Payout · ${p.workerName}`,
          detail: `${p.projectName} · ₹${p.amountInr.toLocaleString('en-IN')} · ${p.internalPaymentId}`,
          status: p.status,
          timestampMs: p.updatedAt?.toMillis() || p.createdAt?.toMillis() || 0,
          targetTab: 'payments',
        });
      }
    }

    for (const d of disputes.slice(0, 5)) {
      list.push({
        id: `disp-${d.id}`,
        kind: 'dispute',
        title: `Dispute: ${d.title}`,
        detail: `${d.raisedByName} · ${d.category} · ₹${d.disputedAmountInr.toLocaleString('en-IN')}`,
        status: d.status,
        timestampMs: d.updatedAt?.toMillis() || d.createdAt?.toMillis() || 0,
        targetTab: 'disputes',
      });
    }

    return list.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 8);
  }, [attendance, workRecords, payments, paymentEvents, disputes]);

  const iconFor = (kind: ActivityEventItem['kind']) => {
    switch (kind) {
      case 'attendance':
        return CalendarCheck;
      case 'work':
        return FileCheck2;
      case 'payment':
        return CreditCard;
      case 'dispute':
        return AlertTriangle;
    }
  };

  return (
    <DotMatrixSurface
      theme="dark"
      accent="neutral"
      className="p-6 rounded-2xl bb-glass-dark transition-colors hover:border-white/[0.17]"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold text-white">Recent Site Activity</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Live chronological ledger across shifts, work proofs, payouts, and disputes
            </p>
          </div>
          <span className="font-mono text-xs text-zinc-400 tabular-nums">
            {events.length} events
          </span>
        </div>

        {events.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-400 border border-dashed border-white/[0.12] rounded-xl bg-white/[0.015]">
            No site events recorded yet. Attendance, work logs, and wage payouts will stream here.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.07]">
            {events.map((ev) => {
              const Icon = iconFor(ev.kind);
              const timeLabel =
                ev.timestampMs > 0
                  ? new Date(ev.timestampMs).toLocaleTimeString('en-IN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '';

              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onNavigateTab(ev.targetTab)}
                  className="w-full py-3 flex items-start justify-between gap-3 text-left hover:bg-white/[0.04] -mx-2 px-2 rounded-xl transition-colors group cursor-pointer"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.11] flex items-center justify-center shrink-0 mt-0.5 group-hover:border-red-500/45 transition-colors">
                      <Icon className="w-3.5 h-3.5 text-zinc-300 group-hover:text-red-400 transition-colors" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-100 group-hover:text-white truncate">
                        {ev.title}
                      </div>
                      <div className="text-xs text-zinc-400 truncate mt-0.5">{ev.detail}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <StatusText status={ev.status} />
                    {timeLabel && (
                      <div className="font-mono text-[10px] text-zinc-500 tabular-nums">
                        {timeLabel}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </DotMatrixSurface>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Contextual Agnes Operations Rail (Crimson Glassmorphism)                */
/* -------------------------------------------------------------------------- */

interface AgnesAlert {
  id: string;
  severity: 'High' | 'Medium' | 'Low';
  category: string;
  headline: string;
  recommendation: string;
  actionLabel: string;
  targetTab: string;
}

interface AgnesContextualPanelProps {
  role: 'builder' | 'contractor';
  attendance: AttendanceRecord[];
  workRecords: WorkRecord[];
  payments: PaymentRecord[];
  disputes: DisputeRecord[];
  assignments: SiteAssignment[];
  projects: ProjectRecord[];
  agnesCases?: AgnesCaseRecord[];
  onNavigateTab: (tab: string) => void;
  onOpenAgnesDrawer: () => void;
}

export function AgnesContextualPanel({
  role,
  attendance,
  workRecords,
  payments,
  disputes,
  assignments,
  agnesCases = [],
  onNavigateTab,
  onOpenAgnesDrawer,
}: AgnesContextualPanelProps) {
  const alerts = useMemo<AgnesAlert[]>(() => {
    const items: AgnesAlert[] = [];

    const openDisputes = disputes.filter((d) => d.status !== 'Resolved');
    if (openDisputes.length > 0) {
      const totalDisputed = openDisputes.reduce((s, d) => s + (d.disputedAmountInr || 0), 0);
      items.push({
        id: 'alert-disputes',
        severity: 'High',
        category: 'Pending Dispute Review',
        headline: `${openDisputes.length} open ${openDisputes.length === 1 ? 'dispute' : 'disputes'} (₹${totalDisputed.toLocaleString('en-IN')} contested)`,
        recommendation:
          'Cross-check verified attendance OTP hashes against payment references and confirm human resolution.',
        actionLabel: 'Inspect Disputes',
        targetTab: 'disputes',
      });
    }

    const anomalousPayments = payments.filter(
      (p) => p.status === 'Failed' || p.status === 'Under Review',
    );
    if (anomalousPayments.length > 0) {
      items.push({
        id: 'alert-pay-anomaly',
        severity: 'High',
        category: 'Payment Anomaly',
        headline: `${anomalousPayments.length} wage ${anomalousPayments.length === 1 ? 'transaction' : 'transactions'} Failed or Under Review`,
        recommendation:
          'Reconcile gateway order references before re-initiating payout to prevent double settlement.',
        actionLabel: 'Open Payment Ledger',
        targetTab: 'payments',
      });
    }

    const flaggedAttendance = attendance.filter((a) => a.status === 'Flagged');
    const unverifiedShifts = attendance.filter(
      (a) => !a.otpVerified && a.status === 'Marked' && !a.locked,
    );
    if (flaggedAttendance.length > 0 || unverifiedShifts.length > 0) {
      items.push({
        id: 'alert-att',
        severity: flaggedAttendance.length > 0 ? 'High' : 'Medium',
        category: 'Attendance Discrepancy',
        headline:
          flaggedAttendance.length > 0
            ? `${flaggedAttendance.length} flagged shift(s) and ${unverifiedShifts.length} awaiting OTP/lock`
            : `${unverifiedShifts.length} shift(s) recorded without 6-digit OTP verification`,
        recommendation:
          role === 'builder'
            ? 'Verify and lock legitimate shifts or flag discrepancies before payroll clearance.'
            : 'Generate 6-digit site OTPs with workers to harden attendance proof.',
        actionLabel: role === 'builder' ? 'Audit Attendance' : 'Confirm Shifts',
        targetTab: role === 'builder' ? 'audit' : 'attendance',
      });
    }

    const pendingWork = workRecords.filter((w) => w.builderReviewStatus === 'Pending');
    if (pendingWork.length > 0) {
      items.push({
        id: 'alert-work',
        severity: 'Medium',
        category: 'Work Verification Queue',
        headline: `${pendingWork.length} work-completion ${pendingWork.length === 1 ? 'log' : 'logs'} awaiting Builder sign-off`,
        recommendation:
          role === 'builder'
            ? 'Review completed deliverables so verified wages can settle on schedule.'
            : 'Follow up with site Builder or attach Agnes Vision site proof to accelerate approval.',
        actionLabel: role === 'builder' ? 'Review Work Logs' : 'View Work Logs',
        targetTab: role === 'builder' ? 'audit' : 'attendance',
      });
    }

    const unackedAssignments = assignments.filter((a) => !a.workerAcknowledged);
    if (unackedAssignments.length > 0 && items.length < 4) {
      items.push({
        id: 'alert-unacked',
        severity: 'Low',
        category: 'Worker Onboarding Sync',
        headline: `${unackedAssignments.length} site ${unackedAssignments.length === 1 ? 'assignment' : 'assignments'} awaiting worker acknowledgement`,
        recommendation:
          'Confirm workers can see their daily rate on the Worker Dashboard to avoid later rate disputes.',
        actionLabel: role === 'builder' ? 'View Sites' : 'Open Workforce',
        targetTab: role === 'builder' ? 'projects' : 'workforce',
      });
    }

    const recentCase = agnesCases.find((c) => c.status !== 'Closed');
    if (recentCase && items.length < 4) {
      items.push({
        id: `case-${recentCase.id}`,
        severity:
          recentCase.riskLevel === 'Critical' || recentCase.riskLevel === 'High'
            ? 'High'
            : 'Medium',
        category: `Agnes ${recentCase.caseType} Case`,
        headline: recentCase.category,
        recommendation: recentCase.recommendedAction,
        actionLabel: 'Inspect Case',
        targetTab: 'disputes',
      });
    }

    return items.slice(0, 4);
  }, [attendance, workRecords, payments, disputes, assignments, agnesCases, role]);

  const panelAgnesState = alerts.some((a) => a.severity === 'High' || a.severity === 'Medium')
    ? 'warning'
    : 'idle';

  return (
    <DotMatrixSurface
      theme="dark"
      accent="crimson"
      className="p-6 rounded-2xl bb-glass-dark-crimson flex flex-col justify-between gap-5"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <AgnesMascot
              state={panelAgnesState}
              size="sm"
              theme="dark"
              interactive
              onClick={onOpenAgnesDrawer}
              ariaLabel="Open Agnes Live Oversight Assistant"
            />
            <div>
              <h3 className="font-display text-base font-bold text-white">Agnes Worksite Guide</h3>
              <p className="text-[11px] text-zinc-300">
                Neutral record guide · Advisory only, never automated decisions
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-zinc-300 tabular-nums pt-1">
            {alerts.length} active
          </span>
        </div>

        {alerts.length === 0 ? (
          <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] flex items-start gap-3">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-xs font-semibold text-white">No Active Discrepancies</div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                Attendance records, payment trails, and disputes show no unresolved conflicts. Open
                Agnes anytime for neutral guidance and structured record summaries.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                className="p-3.5 rounded-xl bg-black/35 border border-white/[0.09] hover:border-white/20 transition-colors space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-400">{alert.category}</span>
                  <StatusText status={alert.severity} />
                </div>
                <div className="text-xs font-semibold text-white leading-snug">
                  {alert.headline}
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">{alert.recommendation}</p>
                <button
                  type="button"
                  onClick={() => onNavigateTab(alert.targetTab)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-red-400 hover:text-red-300 transition-colors cursor-pointer"
                >
                  <span>{alert.actionLabel}</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pt-3 border-t border-white/[0.1] flex items-center justify-between gap-3">
        <span className="text-[11px] text-zinc-300 flex items-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
          <span>Humans decide wages, disputes &amp; eligibility</span>
        </span>
        <button
          type="button"
          onClick={onOpenAgnesDrawer}
          className="px-3.5 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Ask Agnes Guide
        </button>
      </div>
    </DotMatrixSurface>
  );
}

export { Users };
