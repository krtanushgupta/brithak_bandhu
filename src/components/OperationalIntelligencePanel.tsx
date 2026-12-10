import { AlertTriangle, CheckCircle2, ShieldAlert, Sparkles } from 'lucide-react';
import type { OperationalAnomaly } from '../utils/attendanceIntelligence';
import { useAgnesHoverContext } from './agnes';

interface OperationalIntelligencePanelProps {
  theme: 'dark' | 'light';
  anomalies: OperationalAnomaly[];
  onInspectCategory?: (category: OperationalAnomaly['category']) => void;
  onAskAgnes?: () => void;
}

export function OperationalIntelligencePanel({
  theme,
  anomalies,
  onInspectCategory,
  onAskAgnes,
}: OperationalIntelligencePanelProps) {
  const isLight = theme === 'light';
  const hoverCtx = useAgnesHoverContext();

  const highCount = anomalies.filter((a) => a.severity === 'high').length;

  return (
    <div
      onMouseEnter={() =>
        hoverCtx?.scheduleHoverExplanation({
          id: 'agnes-ops-anomaly-panel',
          title: 'Agnes Operational Intelligence',
          detail:
            'Continuously inspects authorized attendance, wage calculations, payments, and disputes for duplicates, mismatches, or unlocked shifts. Never takes unilateral decisions — flags items for human review.',
          state: highCount > 0 ? 'warning' : 'success',
        })
      }
      onMouseLeave={() => hoverCtx?.clearHoverExplanation('agnes-ops-anomaly-panel')}
      className={`p-5 rounded-2xl border space-y-4 ${
        isLight
          ? 'bg-white/90 border-zinc-900/12 shadow-xs'
          : 'bb-glass-dark border-white/[0.09]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-red-500" />
          <h3 className={`font-display text-sm font-bold ${isLight ? 'text-zinc-950' : 'text-white'}`}>
            Agnes Operational Intelligence &amp; Anomaly Monitor
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`font-mono text-[11px] px-2 py-0.5 rounded-md ${
              highCount > 0
                ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
            }`}
          >
            {anomalies.length === 0
              ? 'All Clear'
              : `${anomalies.length} item${anomalies.length === 1 ? '' : 's'} · ${highCount} priority`}
          </span>
          {onAskAgnes && (
            <button
              type="button"
              onClick={onAskAgnes}
              className="text-xs font-semibold text-red-500 hover:underline cursor-pointer"
            >
              Ask Agnes
            </button>
          )}
        </div>
      </div>

      {anomalies.length === 0 ? (
        <div
          className={`flex items-center gap-2.5 text-xs p-3 rounded-xl border ${
            isLight
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-emerald-950/20 border-emerald-500/25 text-emerald-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>
            No duplicate shifts, wage discrepancies, payment failures, or unresolved disputes
            detected in your authorized workspace records.
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {anomalies.slice(0, 6).map((item) => (
            <div
              key={item.id}
              className={`p-3.5 rounded-xl border space-y-1.5 ${
                item.severity === 'high'
                  ? isLight
                    ? 'bg-rose-50/60 border-rose-200'
                    : 'bg-rose-950/20 border-rose-500/30'
                  : isLight
                    ? 'bg-amber-50/60 border-amber-200'
                    : 'bg-amber-950/15 border-amber-500/25'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  {item.severity === 'high' ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  )}
                  <span className={isLight ? 'text-zinc-950' : 'text-white'}>{item.title}</span>
                </div>
                <span className="font-mono text-[10px] uppercase opacity-75 shrink-0">
                  {item.category}
                </span>
              </div>
              <p className={`text-xs leading-relaxed ${isLight ? 'text-zinc-700' : 'text-zinc-300'}`}>
                {item.detail}
              </p>
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[10px] font-mono uppercase tracking-wider text-amber-500">
                  {item.requiresHumanReview ? 'Human Review Required' : 'Pending Verification'}
                </span>
                {onInspectCategory && (
                  <button
                    type="button"
                    onClick={() => onInspectCategory(item.category)}
                    className="text-[11px] font-semibold text-red-500 hover:underline cursor-pointer"
                  >
                    Inspect →
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
