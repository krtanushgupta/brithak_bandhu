import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type VisualEra = 'current' | '1999' | '2010' | '2077';

export interface VisualEraMeta {
  id: VisualEra;
  label: string;
  shortLabel: string;
  tagline: string;
  description: string;
}

export const VISUAL_ERAS: readonly VisualEraMeta[] = [
  {
    id: 'current',
    label: 'Current',
    shortLabel: 'Current',
    tagline: 'CODE RED Glassmorphism',
    description: 'Obsidian frosted glass, crisp borders, and signature crimson accents.',
  },
  {
    id: '1999',
    label: '1999',
    shortLabel: '1999',
    tagline: 'Drafting Terminal',
    description: 'Restrained bevels, drafting-table grids, and monospace ledger framing.',
  },
  {
    id: '2010',
    label: '2010',
    shortLabel: '2010',
    tagline: 'Raised Steel UI',
    description: 'Tactile raised chrome gradients, polished bezels, and crisp depth.',
  },
  {
    id: '2077',
    label: '2077',
    shortLabel: '2077',
    tagline: 'Structural Cyber Grid',
    description: 'High-contrast dark surfaces with restrained cyan and crimson trim lines.',
  },
] as const;

const STORAGE_KEY = 'bb_visual_era';

function isValidEra(value: string | null): value is VisualEra {
  return value === 'current' || value === '1999' || value === '2010' || value === '2077';
}

interface VisualEraContextValue {
  era: VisualEra;
  setEra: (next: VisualEra) => void;
  eraMeta: VisualEraMeta;
}

const VisualEraContext = createContext<VisualEraContextValue>({
  era: 'current',
  setEra: () => undefined,
  eraMeta: VISUAL_ERAS[0],
});

export function VisualEraProvider({ children }: { children: React.ReactNode }) {
  const [era, setEraState] = useState<VisualEra>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return isValidEra(saved) ? saved : 'current';
    } catch {
      return 'current';
    }
  });

  const setEra = (next: VisualEra) => {
    setEraState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors inside sandboxed iframes
    }
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, era);
    } catch {
      // Ignore storage errors inside sandboxed iframes
    }
  }, [era]);

  const value = useMemo<VisualEraContextValue>(() => {
    const eraMeta = VISUAL_ERAS.find((item) => item.id === era) ?? VISUAL_ERAS[0];
    return { era, setEra, eraMeta };
  }, [era]);

  return <VisualEraContext.Provider value={value}>{children}</VisualEraContext.Provider>;
}

export function useVisualEra() {
  return useContext(VisualEraContext);
}
