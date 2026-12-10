import React, { useEffect, useId, useRef } from 'react';

interface LiquidDistortionProps {
  children: React.ReactNode;
  className?: string;
  /** Peak displacement scale during vigorous cursor travel (default 22) */
  intensity?: number;
  /** Color theme for the subtle liquid specular highlight */
  tone?: 'light' | 'dark';
  /** Optional subtle 3D tilt following cursor (default true) */
  enableTilt?: boolean;
}

/**
 * Performant Liquid Distortion Engine
 * Uses a per-instance SVG <feTurbulence> + <feDisplacementMap> animated via
 * direct DOM mutations inside requestAnimationFrame (zero React re-renders per frame).
 * Smoothly springs back to zero distortion on pointer exit, triggers a fluid pulse
 * on touch tap, and respects prefers-reduced-motion.
 */
export function LiquidDistortion({
  children,
  className = '',
  intensity = 22,
  tone = 'light',
  enableTilt = true,
}: LiquidDistortionProps) {
  const rawId = useId();
  const filterId = `bb-liquid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const turbRef = useRef<SVGFETurbulenceElement | null>(null);
  const dispRef = useRef<SVGFEDisplacementMapElement | null>(null);

  const stateRef = useRef({
    scale: 0,
    targetScale: 0,
    freqX: 0.014,
    freqY: 0.018,
    pointerX: 0.5,
    pointerY: 0.5,
    lastX: 0,
    lastY: 0,
    hasLast: false,
    tiltX: 0,
    tiltY: 0,
    targetTiltX: 0,
    targetTiltY: 0,
    rafId: 0,
    running: false,
    reducedMotion: false,
  });

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    stateRef.current.reducedMotion = mq.matches;
    const onChange = (e: MediaQueryListEvent) => {
      stateRef.current.reducedMotion = e.matches;
    };
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
      if (stateRef.current.rafId) {
        window.cancelAnimationFrame(stateRef.current.rafId);
      }
    };
  }, []);

  const ensureLoop = () => {
    const s = stateRef.current;
    if (s.running || s.reducedMotion) return;
    s.running = true;

    const tick = () => {
      // Smooth spring interpolation toward target scale & gentle decay
      s.scale += (s.targetScale - s.scale) * 0.14;
      s.targetScale *= 0.91;

      s.tiltX += (s.targetTiltX - s.tiltX) * 0.12;
      s.tiltY += (s.targetTiltY - s.tiltY) * 0.12;

      const activeScale = s.scale < 0.15 ? 0 : s.scale;

      if (dispRef.current) {
        dispRef.current.setAttribute('scale', activeScale.toFixed(2));
      }
      if (turbRef.current && activeScale > 0) {
        const fx = (0.012 + Math.min(0.018, activeScale * 0.00055)).toFixed(4);
        const fy = (0.016 + Math.min(0.022, activeScale * 0.00065)).toFixed(4);
        turbRef.current.setAttribute('baseFrequency', `${fx} ${fy}`);
      }
      if (contentRef.current) {
        if (activeScale > 0.15) {
          contentRef.current.style.filter = `url(#${filterId})`;
          const zoom = 1 + Math.min(0.026, activeScale * 0.001);
          contentRef.current.style.transform = `scale(${zoom.toFixed(4)})`;
        } else {
          contentRef.current.style.filter = 'none';
          contentRef.current.style.transform = 'scale(1)';
        }
      }
      if (containerRef.current && enableTilt) {
        if (Math.abs(s.tiltX) > 0.03 || Math.abs(s.tiltY) > 0.03) {
          containerRef.current.style.transform = `perspective(1100px) rotateX(${s.tiltX.toFixed(
            2,
          )}deg) rotateY(${s.tiltY.toFixed(2)}deg)`;
        } else {
          containerRef.current.style.transform = 'none';
        }
      }
      if (sheenRef.current) {
        const opacity = Math.min(0.75, activeScale / Math.max(8, intensity));
        sheenRef.current.style.opacity = opacity.toFixed(3);
        const px = (s.pointerX * 100).toFixed(1);
        const py = (s.pointerY * 100).toFixed(1);
        sheenRef.current.style.background =
          tone === 'dark'
            ? `radial-gradient(280px circle at ${px}% ${py}%, rgba(255,255,255,0.16), rgba(220,38,38,0.10) 45%, transparent 72%)`
            : `radial-gradient(300px circle at ${px}% ${py}%, rgba(255,255,255,0.42), rgba(185,28,28,0.06) 45%, transparent 72%)`;
      }

      const settled =
        activeScale === 0 &&
        s.targetScale < 0.1 &&
        Math.abs(s.tiltX) < 0.04 &&
        Math.abs(s.tiltY) < 0.04 &&
        Math.abs(s.targetTiltX) < 0.04 &&
        Math.abs(s.targetTiltY) < 0.04;

      if (settled) {
        s.running = false;
        s.rafId = 0;
        if (contentRef.current) {
          contentRef.current.style.filter = 'none';
          contentRef.current.style.transform = 'scale(1)';
        }
        if (sheenRef.current) {
          sheenRef.current.style.opacity = '0';
        }
        if (containerRef.current && enableTilt) {
          containerRef.current.style.transform = 'none';
        }
        return;
      }

      s.rafId = window.requestAnimationFrame(tick);
    };

    s.rafId = window.requestAnimationFrame(tick);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    if (s.reducedMotion || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    s.pointerX = nx;
    s.pointerY = ny;

    if (s.hasLast) {
      const dx = e.clientX - s.lastX;
      const dy = e.clientY - s.lastY;
      const velocity = Math.min(55, Math.hypot(dx, dy));
      const impulse = Math.max(intensity * 0.34, Math.min(intensity, velocity * 0.85));
      s.targetScale = Math.max(s.targetScale, impulse);
    } else {
      s.targetScale = intensity * 0.55;
      s.hasLast = true;
    }
    s.lastX = e.clientX;
    s.lastY = e.clientY;

    if (enableTilt) {
      s.targetTiltY = (nx - 0.5) * 4.5;
      s.targetTiltX = (0.5 - ny) * 4.5;
    }

    ensureLoop();
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    if (s.reducedMotion) return;
    s.hasLast = false;
    s.lastX = e.clientX;
    s.lastY = e.clientY;
    s.targetScale = intensity * 0.65;
    ensureLoop();
  };

  const handlePointerLeave = () => {
    const s = stateRef.current;
    s.hasLast = false;
    s.targetScale = 0;
    s.targetTiltX = 0;
    s.targetTiltY = 0;
    ensureLoop();
  };

  const handleTouchPulse = (e: React.TouchEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    if (s.reducedMotion || !containerRef.current) return;
    const touch = e.touches[0];
    if (touch) {
      const rect = containerRef.current.getBoundingClientRect();
      s.pointerX = Math.max(0, Math.min(1, (touch.clientX - rect.left) / Math.max(1, rect.width)));
      s.pointerY = Math.max(0, Math.min(1, (touch.clientY - rect.top) / Math.max(1, rect.height)));
    }
    s.targetScale = intensity * 0.85;
    ensureLoop();
  };

  return (
    <div
      ref={containerRef}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onTouchStart={handleTouchPulse}
      className={`relative overflow-hidden will-change-transform ${className}`}
    >
      {/* Hidden SVG Filter Definition scoped to this instance */}
      <svg
        className="pointer-events-none absolute w-0 h-0 overflow-hidden"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <filter id={filterId} x="-8%" y="-8%" width="116%" height="116%">
            <feTurbulence
              ref={turbRef}
              type="fractalNoise"
              baseFrequency="0.014 0.018"
              numOctaves={2}
              seed={7}
              result="liquidNoise"
            />
            <feDisplacementMap
              ref={dispRef}
              in="SourceGraphic"
              in2="liquidNoise"
              scale={0}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      {/* Distorted visual layer */}
      <div ref={contentRef} className="w-full h-full will-change-transform">
        {children}
      </div>

      {/* Cursor-tracked liquid specular highlight */}
      <div
        ref={sheenRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-200 mix-blend-overlay"
      />
    </div>
  );
}
