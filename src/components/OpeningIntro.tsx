import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

interface OpeningIntroProps {
  onComplete: () => void;
}

export function OpeningIntro({ onComplete }: OpeningIntroProps) {
  const prefersReduced = useReducedMotion();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const duration = prefersReduced ? 260 : 1200;
    const timer = window.setTimeout(() => {
      setVisible(false);
      window.setTimeout(onComplete, prefersReduced ? 100 : 260);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [onComplete, prefersReduced]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="dialog"
          aria-label="Bhritak Bandhu introduction"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.12 : 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-0 z-50 bg-[#07070B] flex flex-col items-center justify-center px-6 overflow-hidden"
        >
          <div className="absolute inset-0 bb-blueprint-grid opacity-55 pointer-events-none" />
          <div className="absolute inset-0 codered-hero-glow pointer-events-none" />

          <div className="relative z-10 flex flex-col items-center text-center max-w-2xl">
            <motion.div
              initial={prefersReduced ? { opacity: 1 } : { scaleX: 0, opacity: 0 }}
              animate={{ scaleX: 1, opacity: 1 }}
              transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
              className="w-20 h-[3px] rounded-full bb-crimson-gradient mb-7 origin-center"
            />
            <motion.div
              initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="font-display text-4xl sm:text-6xl font-extrabold tracking-[-0.04em] text-white"
            >
              Bhritak <span className="text-red-500">Bandhu</span>
            </motion.div>
            <motion.p
              initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.38, delay: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="mt-4 text-sm sm:text-base text-zinc-400 tracking-wide"
            >
              Verified Attendance · Transparent Wages · Accountable Sites
            </motion.p>
          </div>
          <button
            type="button"
            onClick={() => {
              setVisible(false);
              onComplete();
            }}
            className="absolute bottom-8 text-xs text-zinc-400 hover:text-white transition-colors px-4 py-2 min-h-[40px] cursor-pointer"
          >
            Skip introduction
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
