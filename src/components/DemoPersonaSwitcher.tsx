import { Building2, HardHat, Sparkles, UserCheck, Users } from 'lucide-react';
import { DEMO_PERSONA_LIST, type DemoPersonaProfile } from '../data/demoPersonas';
import { useAgnesHoverContext } from './agnes/AgnesHoverContext';
import type { DemoPersonaId } from '../types';

interface DemoPersonaSwitcherProps {
  activePersona: DemoPersonaId;
  onSelect: (persona: DemoPersonaId) => void;
  theme?: 'dark' | 'light';
  compact?: boolean;
}

function getPersonaIcon(persona: DemoPersonaProfile) {
  switch (persona.id) {
    case 'builder':
      return Building2;
    case 'contractor':
      return Users;
    case 'skilled_worker':
      return UserCheck;
    case 'dihadi_worker':
      return HardHat;
  }
}

export function DemoPersonaSwitcher({
  activePersona,
  onSelect,
  theme = 'dark',
  compact = false,
}: DemoPersonaSwitcherProps) {
  const hoverCtx = useAgnesHoverContext();
  const isLight = theme === 'light';

  return (
    <div
      role="group"
      aria-label="Demonstration persona switcher"
      className={`inline-flex items-center gap-1 rounded-xl p-1 border ${
        isLight
          ? 'bg-white/90 border-zinc-900/12 shadow-xs'
          : 'bg-white/[0.05] backdrop-blur-md border-white/[0.11]'
      }`}
    >
      {!compact && (
        <span
          className={`hidden 2xl:inline-flex items-center gap-1 px-2 text-[10px] font-mono uppercase tracking-wider ${
            isLight ? 'text-zinc-500' : 'text-zinc-400'
          }`}
        >
          <Sparkles className="w-3 h-3 text-red-500" />
          Demo
        </span>
      )}
      {DEMO_PERSONA_LIST.map((persona) => {
        const Icon = getPersonaIcon(persona);
        const active = activePersona === persona.id;
        return (
          <button
            key={persona.id}
            type="button"
            onClick={() => onSelect(persona.id)}
            onMouseEnter={() =>
              hoverCtx?.scheduleHoverExplanation({
                id: `demo-persona-${persona.id}`,
                title: persona.title,
                detail: persona.hoverExplanation,
                state: persona.id === 'dihadi_worker' ? 'greeting' : 'listening',
              })
            }
            onMouseLeave={() => hoverCtx?.clearHoverExplanation(`demo-persona-${persona.id}`)}
            onFocus={() =>
              hoverCtx?.scheduleHoverExplanation({
                id: `demo-persona-${persona.id}`,
                title: persona.title,
                detail: persona.hoverExplanation,
                state: persona.id === 'dihadi_worker' ? 'greeting' : 'listening',
              })
            }
            onBlur={() => hoverCtx?.clearHoverExplanation(`demo-persona-${persona.id}`)}
            aria-pressed={active}
            title={`${persona.title} (${persona.sampleName})`}
            className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 ${
              active
                ? isLight
                  ? 'bg-zinc-950 text-white shadow-xs'
                  : 'bg-red-600 text-white shadow-xs'
                : isLight
                  ? 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/5'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{persona.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
