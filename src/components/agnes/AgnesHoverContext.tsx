import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AgnesState } from './types';

export interface AgnesHoverExplanation {
  id: string;
  title: string;
  detail: string;
  state?: AgnesState;
}

export interface AgnesValidationReaction {
  fieldId: string;
  state: AgnesState;
  message: string;
}

interface AgnesHoverContextValue {
  hoverExplanation: AgnesHoverExplanation | null;
  validationReaction: AgnesValidationReaction | null;
  setHoverExplanation: (item: AgnesHoverExplanation | null) => void;
  scheduleHoverExplanation: (item: AgnesHoverExplanation) => void;
  clearHoverExplanation: (id?: string) => void;
  setValidationReaction: (reaction: AgnesValidationReaction | null) => void;
  clearValidationReaction: (fieldId?: string) => void;
}

const AgnesHoverContext = createContext<AgnesHoverContextValue | null>(null);

export function AgnesHoverProvider({ children }: { children: React.ReactNode }) {
  const [hoverExplanation, setHoverExplanationState] = useState<AgnesHoverExplanation | null>(null);
  const [validationReaction, setValidationReactionState] =
    useState<AgnesValidationReaction | null>(null);

  const enterTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const setHoverExplanation = useCallback(
    (item: AgnesHoverExplanation | null) => {
      clearTimers();
      setHoverExplanationState(item);
    },
    [clearTimers],
  );

  const scheduleHoverExplanation = useCallback(
    (item: AgnesHoverExplanation) => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = null;
      }
      if (enterTimerRef.current !== null) {
        window.clearTimeout(enterTimerRef.current);
      }
      enterTimerRef.current = window.setTimeout(() => {
        setHoverExplanationState(item);
        enterTimerRef.current = null;
      }, 150);
    },
    [],
  );

  const clearHoverExplanation = useCallback((id?: string) => {
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
    }
    leaveTimerRef.current = window.setTimeout(() => {
      setHoverExplanationState((prev) => {
        if (!prev) return null;
        if (id && prev.id !== id) return prev;
        return null;
      });
      leaveTimerRef.current = null;
    }, 180);
  }, []);

  const setValidationReaction = useCallback((reaction: AgnesValidationReaction | null) => {
    setValidationReactionState(reaction);
  }, []);

  const clearValidationReaction = useCallback((fieldId?: string) => {
    setValidationReactionState((prev) => {
      if (!prev) return null;
      if (fieldId && prev.fieldId !== fieldId) return prev;
      return null;
    });
  }, []);

  const value = useMemo<AgnesHoverContextValue>(
    () => ({
      hoverExplanation,
      validationReaction,
      setHoverExplanation,
      scheduleHoverExplanation,
      clearHoverExplanation,
      setValidationReaction,
      clearValidationReaction,
    }),
    [
      hoverExplanation,
      validationReaction,
      setHoverExplanation,
      scheduleHoverExplanation,
      clearHoverExplanation,
      setValidationReaction,
      clearValidationReaction,
    ],
  );

  return <AgnesHoverContext.Provider value={value}>{children}</AgnesHoverContext.Provider>;
}

export function useAgnesHoverContext(): AgnesHoverContextValue | null {
  return useContext(AgnesHoverContext);
}

/**
 * Attaches mouse-hover and keyboard-focus contextual explanations directly to Agnes.
 * Zero Firestore writes; purely client-side visual guidance.
 */
export function useAgnesHover(item: AgnesHoverExplanation | null) {
  const ctx = useAgnesHoverContext();

  return useMemo(() => {
    if (!ctx || !item) return {};
    return {
      onMouseEnter: () => ctx.scheduleHoverExplanation(item),
      onMouseLeave: () => ctx.clearHoverExplanation(item.id),
      onFocus: () => ctx.scheduleHoverExplanation(item),
      onBlur: () => ctx.clearHoverExplanation(item.id),
    };
  }, [ctx, item?.id, item?.title, item?.detail, item?.state]);
}

interface AgnesHoverTargetProps extends React.HTMLAttributes<HTMLDivElement> {
  explanationId: string;
  title: string;
  detail: string;
  agnesState?: AgnesState;
  children: React.ReactNode;
}

export function AgnesHoverTarget({
  explanationId,
  title,
  detail,
  agnesState = 'listening',
  children,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  ...rest
}: AgnesHoverTargetProps) {
  const hoverProps = useAgnesHover({
    id: explanationId,
    title,
    detail,
    state: agnesState,
  });

  return (
    <div
      {...rest}
      onMouseEnter={(e) => {
        hoverProps.onMouseEnter?.();
        onMouseEnter?.(e);
      }}
      onMouseLeave={(e) => {
        hoverProps.onMouseLeave?.();
        onMouseLeave?.(e);
      }}
      onFocus={(e) => {
        hoverProps.onFocus?.();
        onFocus?.(e);
      }}
      onBlur={(e) => {
        hoverProps.onBlur?.();
        onBlur?.(e);
      }}
    >
      {children}
    </div>
  );
}
