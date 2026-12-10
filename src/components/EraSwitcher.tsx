import { Layers } from 'lucide-react';
import { VISUAL_ERAS, useVisualEra, type VisualEra } from '../hooks/useVisualEra';

interface EraSwitcherProps {
  compact?: boolean;
  className?: string;
  showCaption?: boolean;
}

/**
 * Presentation-only 4-Era Visual Selector (Current | 1999 | 2010 | 2077).
 * Never alters authentication, roles, Firestore data, or Worker Portal usability.
 */
export function EraSwitcher({
  compact = false,
  className = '',
  showCaption = false,
}: EraSwitcherProps) {
  const { era, setEra, eraMeta } = useVisualEra();

  const handleSelect = (next: VisualEra) => {
    setEra(next);
  };

  if (compact) {
    return (
      <div className={`space-y-1.5 ${className}`}>
        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
            <Layers className="w-3.5 h-3.5 text-red-400 shrink-0" />
            <span>Visual Era</span>
          </span>
          <span className="font-mono text-[10px] text-zinc-500 truncate">{eraMeta.tagline}</span>
        </div>
        <div
          role="radiogroup"
          aria-label="Visual presentation era"
          className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/[0.08]"
        >
          {VISUAL_ERAS.map((item) => {
            const active = era === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSelect(item.id)}
                title={`${item.label} — ${item.tagline} (presentation only)`}
                className={`px-1.5 py-1.5 rounded-md text-[11px] font-mono font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-red-600 text-white shadow-[0_0_12px_rgba(220,38,38,0.35)]'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col sm:flex-row sm:items-center gap-2.5 ${className}`}>
      <div className="flex items-center gap-2 shrink-0">
        <Layers className="w-4 h-4 text-red-400 shrink-0" />
        <span className="text-xs font-medium text-zinc-300 whitespace-nowrap">Visual Era</span>
      </div>
      <div
        role="radiogroup"
        aria-label="Visual presentation era"
        className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.1] self-start sm:self-auto"
      >
        {VISUAL_ERAS.map((item) => {
          const active = era === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => handleSelect(item.id)}
              title={`${item.label} — ${item.tagline}`}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium whitespace-nowrap transition-all cursor-pointer ${
                active
                  ? 'bg-red-600 text-white shadow-[0_4px_14px_rgba(220,38,38,0.35)]'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.07]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {showCaption && (
        <span className="text-[11px] text-zinc-400 leading-tight">
          <span className="text-zinc-200 font-medium">{eraMeta.tagline}</span> · Presentation only
        </span>
      )}
    </div>
  );
}
