import React, { useRef, useState } from 'react';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';

export const BB_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

/* -------------------------------------------------------------------------- */
/* 1. Top Scroll Progress Indicator (CODE RED Crimson Line)                   */
/* -------------------------------------------------------------------------- */

interface ScrollProgressBarProps {
  tone?: 'light' | 'dark';
}

export function ScrollProgressBar({ tone = 'dark' }: ScrollProgressBarProps) {
  const prefersReduced = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 220,
    damping: 32,
    restDelta: 0.001,
  });

  if (prefersReduced) return null;

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className={`fixed top-0 left-0 right-0 h-[2.5px] z-50 origin-left pointer-events-none ${
        tone === 'dark'
          ? 'bg-gradient-to-r from-red-700 via-red-500 to-rose-400'
          : 'bg-gradient-to-r from-red-800 via-red-600 to-red-500'
      }`}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Scroll-Triggered Reveal Container (Respects Reduced Motion)             */
/* -------------------------------------------------------------------------- */

interface ScrollRevealProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  amount?: number;
}

export function ScrollReveal({
  children,
  className = '',
  delay = 0,
  y = 18,
  amount = 0.14,
}: ScrollRevealProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount }}
      transition={{ duration: 0.45, delay, ease: BB_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Scroll-Linked Parallax Layer (Disabled under Reduced Motion)            */
/* -------------------------------------------------------------------------- */

interface ParallaxLayerProps {
  children: React.ReactNode;
  className?: string;
  offset?: number;
}

export function ParallaxLayer({
  children,
  className = '',
  offset = 20,
}: ParallaxLayerProps) {
  const prefersReduced = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'end start'],
  });
  const y = useTransform(scrollYProgress, [0, 1], [-offset, offset]);

  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <div ref={ref} className={className}>
      <motion.div style={{ y }} className="w-full h-full will-change-transform">
        {children}
      </motion.div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Progressive Word-by-Word Reveal Heading                                 */
/* -------------------------------------------------------------------------- */

interface RevealHeadingProps {
  text: string;
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
  delay?: number;
  highlightLastWords?: number;
  highlightClassName?: string;
}

export function RevealHeading({
  text,
  as = 'h2',
  className = '',
  delay = 0,
  highlightLastWords = 0,
  highlightClassName = 'text-red-500',
}: RevealHeadingProps) {
  const prefersReduced = useReducedMotion();
  const words = text.split(' ');
  const splitIdx =
    highlightLastWords > 0 ? Math.max(0, words.length - highlightLastWords) : words.length;
  const Tag = as;

  if (prefersReduced) {
    return (
      <Tag className={className}>
        {words.map((word, idx) => (
          <span
            key={`${word}-${idx}`}
            className={`inline-block mr-[0.26em] last:mr-0 ${
              idx >= splitIdx ? highlightClassName : ''
            }`}
          >
            {word}
          </span>
        ))}
      </Tag>
    );
  }

  return (
    <Tag className={className}>
      {words.map((word, idx) => {
        const isHighlighted = idx >= splitIdx;
        return (
          <span
            key={`${word}-${idx}`}
            className="inline-block overflow-hidden align-bottom mr-[0.26em] last:mr-0"
          >
            <motion.span
              initial={{ y: '100%', opacity: 0 }}
              whileInView={{ y: '0%', opacity: 1 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{
                duration: 0.46,
                delay: delay + idx * 0.03,
                ease: BB_EASE,
              }}
              className={`inline-block ${isHighlighted ? highlightClassName : ''}`}
            >
              {word}
            </motion.span>
          </span>
        );
      })}
    </Tag>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Magnetic Micro-Interaction Button Wrapper (Calm & Tactile)              */
/* -------------------------------------------------------------------------- */

interface MagneticButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
  strength?: number;
}

export function MagneticButton({
  children,
  className = '',
  strength = 0.12,
  onClick,
  type = 'button',
  disabled,
  ...rest
}: MagneticButtonProps) {
  const prefersReduced = useReducedMotion();
  const ref = useRef<HTMLButtonElement | null>(null);
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, { stiffness: 320, damping: 24, mass: 0.5 });
  const y = useSpring(rawY, { stiffness: 320, damping: 24, mass: 0.5 });

  const handleMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (prefersReduced || e.pointerType === 'touch' || disabled || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    rawX.set(dx * strength);
    rawY.set(dy * strength);
  };

  const handleLeave = () => {
    rawX.set(0);
    rawY.set(0);
  };

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={disabled}
      onClick={onClick}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      style={prefersReduced ? undefined : { x, y }}
      whileTap={disabled || prefersReduced ? undefined : { scale: 0.98 }}
      className={className}
      {...(rest as Record<string, unknown>)}
    >
      {children}
    </motion.button>
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Interactive Architectural Glass Surface (Subtle Pointer Light)          */
/* -------------------------------------------------------------------------- */

interface DotMatrixSurfaceProps {
  children: React.ReactNode;
  className?: string;
  theme?: 'dark' | 'light';
  accent?: 'crimson' | 'neutral' | 'emerald' | 'purple' | 'teal';
}

export function DotMatrixSurface({
  children,
  className = '',
  theme = 'dark',
  accent = 'crimson',
}: DotMatrixSurfaceProps) {
  const prefersReduced = useReducedMotion();
  const [spot, setSpot] = useState<{ x: number; y: number; active: boolean }>({
    x: 50,
    y: 50,
    active: false,
  });

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (prefersReduced || e.pointerType === 'touch') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
    setSpot({ x, y, active: true });
  };

  const handleLeave = () => {
    setSpot((prev) => ({ ...prev, active: false }));
  };

  const isEmerald = accent === 'emerald' || accent === 'teal';
  const glowColor =
    theme === 'dark'
      ? isEmerald
        ? 'rgba(16, 185, 129, 0.11)'
        : accent === 'neutral'
          ? 'rgba(255, 255, 255, 0.05)'
          : 'rgba(220, 38, 38, 0.12)'
      : isEmerald
        ? 'rgba(16, 185, 129, 0.06)'
        : accent === 'neutral'
          ? 'rgba(17, 17, 22, 0.03)'
          : 'rgba(185, 28, 28, 0.05)';

  return (
    <div
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`relative overflow-hidden ${className}`}
    >
      {!prefersReduced && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: spot.active ? 1 : 0,
            background: `radial-gradient(280px circle at ${spot.x}% ${spot.y}%, ${glowColor}, transparent 70%)`,
          }}
        />
      )}
      <div className="relative z-10">{children}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 7. CODE RED Glassmorphism & Worker Light Ambient Backdrop                  */
/* -------------------------------------------------------------------------- */

interface GlassAmbientBackdropProps {
  theme: 'dark' | 'light';
}

export function GlassAmbientBackdrop({ theme }: GlassAmbientBackdropProps) {
  if (theme === 'light') {
    return (
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none overflow-hidden z-0"
      >
        <div
          className="absolute inset-x-0 top-0 h-52 opacity-50"
          style={{
            background:
              'radial-gradient(55% 100% at 85% 0%, rgba(220, 38, 38, 0.05) 0%, transparent 72%), radial-gradient(45% 100% at 15% 0%, rgba(16, 185, 129, 0.05) 0%, transparent 70%)',
          }}
        />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none overflow-hidden z-0"
    >
      <div className="absolute inset-x-0 top-0 h-72 codered-hero-glow" />
      <div className="absolute inset-0 bb-blueprint-grid opacity-35 [mask-image:linear-gradient(180deg,black_0%,transparent_72%)]" />
    </div>
  );
}
