import React, { useId, useState } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import { getAgnesMotionRig, AGNES_EASE } from './AnimationController';
import {
  AGNES_STATE_META,
  getExpressionSpec,
  useNaturalBlink,
} from './ExpressionController';
import type { AgnesSize, AgnesState, AgnesTheme } from './types';

export interface AgnesMascotProps {
  state?: AgnesState;
  size?: AgnesSize;
  theme?: AgnesTheme;
  interactive?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
  showStateCaption?: boolean;
  className?: string;
}

const SIZE_MAP: Record<AgnesSize, { width: number; height: number }> = {
  xs: { width: 30, height: 34 },
  sm: { width: 50, height: 56 },
  md: { width: 84, height: 96 },
  lg: { width: 132, height: 150 },
  xl: { width: 180, height: 204 },
};

function renderVisorEye(
  cx: number,
  cy: number,
  mode: 'open' | 'happy' | 'attentive' | 'concerned' | 'focused' | 'scan',
  color: string,
  blinking: boolean,
  side: 'left' | 'right',
  isCompact: boolean,
  reducedMotion: boolean,
) {
  if (blinking && mode !== 'happy') {
    return (
      <g>
        <circle cx={cx - 4} cy={cy + 0.8} r={1.25} fill={color} />
        <circle cx={cx} cy={cy + 1.4} r={1.35} fill={color} />
        <circle cx={cx + 4} cy={cy + 0.8} r={1.25} fill={color} />
      </g>
    );
  }

  switch (mode) {
    case 'happy':
      return (
        <g>
          <path
            d={`M ${cx - 5.2} ${cy + 1.4} Q ${cx} ${cy - 4.6} ${cx + 5.2} ${cy + 1.4}`}
            fill="none"
            stroke={color}
            strokeWidth={isCompact ? 2.6 : 2.3}
            strokeLinecap="round"
          />
          {!isCompact && (
            <>
              <circle cx={cx - 5.2} cy={cy + 1.4} r={1.2} fill={color} />
              <circle cx={cx + 5.2} cy={cy + 1.4} r={1.2} fill={color} />
            </>
          )}
        </g>
      );

    case 'attentive':
      return (
        <g>
          <rect x={cx - 4.4} y={cy - 3.4} width={8.8} height={6.8} rx={3.2} fill={color} />
          <line
            x1={side === 'left' ? cx - 5.8 : cx - 4.2}
            y1={side === 'left' ? cy - 6.4 : cy - 5.2}
            x2={side === 'left' ? cx + 4.2 : cx + 5.8}
            y2={side === 'left' ? cy - 5.2 : cy - 6.4}
            stroke={color}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
        </g>
      );

    case 'concerned':
      return (
        <g>
          <ellipse cx={cx} cy={cy + 0.6} rx={4.1} ry={4.3} fill={color} />
          <line
            x1={side === 'left' ? cx - 5.6 : cx - 4}
            y1={side === 'left' ? cy - 4.6 : cy - 6.6}
            x2={side === 'left' ? cx + 4 : cx + 5.6}
            y2={side === 'left' ? cy - 6.6 : cy - 4.6}
            stroke={color}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
        </g>
      );

    case 'focused':
      return (
        <g>
          <ellipse cx={cx} cy={cy} rx={4.6} ry={5.2} fill={color} />
          <circle cx={cx + 1.2} cy={cy - 1.4} r={1.4} fill="#09090D" opacity={0.5} />
        </g>
      );

    case 'scan':
      return (
        <motion.g
          animate={reducedMotion ? undefined : { x: [-2, 2, -2] }}
          transition={
            reducedMotion ? undefined : { duration: 1.5, repeat: Infinity, ease: 'easeInOut' }
          }
        >
          <circle cx={cx - 3.2} cy={cy} r={1.65} fill={color} />
          <circle cx={cx} cy={cy} r={2.05} fill={color} />
          <circle cx={cx + 3.2} cy={cy} r={1.65} fill={color} />
        </motion.g>
      );

    case 'open':
    default:
      return (
        <g>
          <rect x={cx - 4.2} y={cy - 4.6} width={8.4} height={9.2} rx={4.2} fill={color} />
          {!isCompact && (
            <circle cx={cx + 1.4} cy={cy - 1.8} r={1.35} fill="#09090D" opacity={0.38} />
          )}
        </g>
      );
  }
}

function renderMouth(
  mode: 'calm' | 'smile' | 'happy' | 'neutral' | 'concerned' | 'listening',
  color: string,
) {
  switch (mode) {
    case 'happy':
      return (
        <path
          d="M 53.5 76.5 Q 60 82.8 66.5 76.5"
          fill="none"
          stroke={color}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
      );
    case 'smile':
      return (
        <path
          d="M 54.5 77 Q 60 81.4 65.5 77"
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
        />
      );
    case 'neutral':
      return (
        <line
          x1={55.5}
          y1={78}
          x2={64.5}
          y2={78}
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
          opacity={0.85}
        />
      );
    case 'concerned':
      return (
        <path
          d="M 55 80 Q 60 76.5 65 80"
          fill="none"
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      );
    case 'listening':
      return (
        <g>
          <circle cx={56.5} cy={78} r={1.25} fill={color} opacity={0.85} />
          <circle cx={60} cy={78} r={1.55} fill={color} />
          <circle cx={63.5} cy={78} r={1.25} fill={color} opacity={0.85} />
        </g>
      );
    case 'calm':
    default:
      return (
        <path
          d="M 55.5 77.2 Q 60 80.2 64.5 77.2"
          fill="none"
          stroke={color}
          strokeWidth={1.85}
          strokeLinecap="round"
          opacity={0.9}
        />
      );
  }
}

/**
 * Original Agnes Worksite Guide — Distinctive Hard-Hat Silhouette for Bhritak Bandhu.
 * Neutral, approachable, composed, and fully respects prefers-reduced-motion.
 */
export function AgnesMascot({
  state = 'idle',
  size = 'md',
  theme = 'dark',
  interactive = false,
  onClick,
  ariaLabel,
  showStateCaption = false,
  className = '',
}: AgnesMascotProps) {
  const uid = useId().replace(/:/g, '');
  const prefersReduced = Boolean(useReducedMotion());
  const [isHovered, setIsHovered] = useState(false);
  const [pointerGaze, setPointerGaze] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const isCompact = size === 'xs' || size === 'sm';
  const blinking = useNaturalBlink(
    prefersReduced || state === 'thinking' || state === 'success' || isCompact,
  );
  const rig = getAgnesMotionRig(state, isHovered);
  const expr = getExpressionSpec(state, isHovered && !prefersReduced ? pointerGaze : undefined);
  const meta = AGNES_STATE_META[state];
  const dims = SIZE_MAP[size];

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!interactive || prefersReduced || isCompact) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setPointerGaze({ x: nx * 2.2, y: ny * 1.5 });
  };

  const handlePointerLeave = () => {
    setIsHovered(false);
    setPointerGaze({ x: 0, y: 0 });
  };

  const shellFillTop = theme === 'light' ? '#FFFFFF' : '#F4F4F7';
  const shellFillBottom = theme === 'light' ? '#E4E4EA' : '#D4D4DF';
  const outlineStroke = theme === 'light' ? '#14141A' : '#09090D';

  const svgContent = (
    <svg
      width={dims.width}
      height={dims.height}
      viewBox="0 0 120 138"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="select-none overflow-visible"
      aria-hidden="true"
    >
      <defs>
        {/* Signature CODE RED Safety Helmet Gradient */}
        <linearGradient id={`helmetGrad-${uid}`} x1="18" y1="14" x2="104" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EF4444" />
          <stop offset="55%" stopColor="#DC2626" />
          <stop offset="100%" stopColor="#991B1B" />
        </linearGradient>

        {/* Brushed Steel & Graphite Brim Trim */}
        <linearGradient id={`brimGrad-${uid}`} x1="20" y1="44" x2="100" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#272732" />
          <stop offset="50%" stopColor="#3F3F50" />
          <stop offset="100%" stopColor="#1E1E28" />
        </linearGradient>

        {/* Ceramic White Body Shell */}
        <linearGradient id={`shellGrad-${uid}`} x1="28" y1="54" x2="92" y2="122" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={shellFillTop} />
          <stop offset="100%" stopColor={shellFillBottom} />
        </linearGradient>

        {/* Deep Obsidian Visor */}
        <linearGradient id={`visorGrad-${uid}`} x1="30" y1="50" x2="90" y2="90" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#181822" />
          <stop offset="100%" stopColor="#09090D" />
        </linearGradient>

        {/* Subtle Architectural Dot Texture on Helmet */}
        <pattern id={`helmetDots-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse">
          <circle cx="3" cy="3" r="1.05" fill="#FFFFFF" fillOpacity="0.24" />
        </pattern>

        {/* Soft State Halo */}
        <radialGradient id={`halo-${uid}`} cx="50%" cy="48%" r="50%">
          <stop offset="0%" stopColor={meta.accentHex} stopOpacity="0.28" />
          <stop offset="68%" stopColor="#DC2626" stopOpacity="0.06" />
          <stop offset="100%" stopColor={meta.accentHex} stopOpacity="0" />
        </radialGradient>
      </defs>

      <motion.circle
        cx="60"
        cy="66"
        r="50"
        fill={`url(#halo-${uid})`}
        animate={prefersReduced ? { opacity: 0.2 } : { opacity: rig.auraOpacity }}
        transition={
          prefersReduced ? undefined : { duration: 2.8, repeat: Infinity, ease: 'easeInOut' }
        }
      />

      <motion.ellipse
        cx="60"
        cy="130"
        rx="26"
        ry="4.2"
        fill={theme === 'light' ? '#14141A' : '#000000'}
        animate={prefersReduced ? { opacity: 0.2 } : rig.shadow}
        transition={prefersReduced ? undefined : rig.shadowTransition}
        style={{ transformOrigin: '60px 130px' }}
      />

      <motion.g
        animate={prefersReduced ? undefined : rig.body}
        transition={prefersReduced ? undefined : rig.bodyTransition}
        style={{ transformOrigin: '60px 76px' }}
      >
        {/* Left Hand */}
        <motion.g
          animate={prefersReduced ? undefined : rig.leftArm}
          transition={prefersReduced ? undefined : rig.leftArmTransition}
          style={{ transformOrigin: '30px 96px' }}
        >
          <rect
            x="17.5"
            y="91"
            width="11"
            height="20"
            rx="5.5"
            transform="rotate(14 23 101)"
            fill={`url(#shellGrad-${uid})`}
            stroke={outlineStroke}
            strokeWidth="1.6"
          />
          <circle cx="22.8" cy="103" r="1.8" fill="#10B981" />
        </motion.g>

        {/* Right Hand */}
        <motion.g
          animate={prefersReduced ? undefined : rig.rightArm}
          transition={prefersReduced ? undefined : rig.rightArmTransition}
          style={{ transformOrigin: '90px 96px' }}
        >
          <rect
            x="91.5"
            y="91"
            width="11"
            height="20"
            rx="5.5"
            transform="rotate(-14 97 101)"
            fill={`url(#shellGrad-${uid})`}
            stroke={outlineStroke}
            strokeWidth="1.6"
          />
          <circle cx="97.2" cy="103" r="1.8" fill="#EF4444" />
        </motion.g>

        {/* Torso Shell */}
        <path
          d="M 35 90 C 35 84, 42 82, 60 82 C 78 82, 85 84, 85 90 L 82 114 C 81 121, 72 124, 60 124 C 48 124, 39 121, 38 114 Z"
          fill={`url(#shellGrad-${uid})`}
          stroke={outlineStroke}
          strokeWidth="1.8"
        />

        {/* High-Visibility Collar Trim */}
        <path
          d="M 41 91 Q 60 97.5 79 91"
          fill="none"
          stroke="#DC2626"
          strokeWidth="3"
          strokeLinecap="round"
        />

        {/* Neutral Trust Emblem on Chest */}
        <g>
          <rect
            x="51"
            y="100"
            width="18"
            height="16"
            rx="5"
            fill="#0D0D13"
            stroke={meta.shieldHex}
            strokeWidth="1.5"
          />
          {expr.shieldGlyph === 'check' && (
            <path
              d="M 55.6 108.2 L 58.6 111.2 L 64.6 105"
              fill="none"
              stroke="#34D399"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {expr.shieldGlyph === 'alert' && (
            <g>
              <line
                x1="60"
                y1="104.3"
                x2="60"
                y2="109"
                stroke="#FBBF24"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <circle cx="60" cy="112" r="1.25" fill="#FBBF24" />
            </g>
          )}
          {expr.shieldGlyph === 'pulse' && (
            <g>
              <circle cx="56" cy="108" r="1.4" fill="#38BDF8" />
              <circle cx="60" cy="108" r="1.65" fill="#F8FAFC" />
              <circle cx="64" cy="108" r="1.4" fill="#EF4444" />
            </g>
          )}
          {expr.shieldGlyph === 'neutral' && (
            <g>
              <line
                x1="55.5"
                y1="108"
                x2="64.5"
                y2="108"
                stroke="#E4E4E7"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <circle cx="55.5" cy="108" r="1.4" fill="#10B981" />
              <circle cx="64.5" cy="108" r="1.4" fill="#EF4444" />
            </g>
          )}
        </g>

        {/* Head & Hard-Hat Silhouette */}
        <motion.g
          animate={prefersReduced ? undefined : rig.head}
          transition={prefersReduced ? undefined : rig.headTransition}
          style={{ transformOrigin: '60px 66px' }}
        >
          {/* Side Comms Pods */}
          <rect
            x="22.5"
            y="59"
            width="6.5"
            height="17"
            rx="3.2"
            fill="#14141C"
            stroke="#52525B"
            strokeWidth="1.3"
          />
          <rect
            x="91"
            y="59"
            width="6.5"
            height="17"
            rx="3.2"
            fill="#14141C"
            stroke="#EF4444"
            strokeWidth="1.3"
          />

          {/* Lower Head Shell */}
          <rect
            x="27.5"
            y="45"
            width="65"
            height="43"
            rx="20"
            fill={`url(#shellGrad-${uid})`}
            stroke={outlineStroke}
            strokeWidth="1.8"
          />

          {/* Obsidian Faceplate Visor */}
          <rect
            x="33.5"
            y="52"
            width="53"
            height="32.5"
            rx="14"
            fill={`url(#visorGrad-${uid})`}
            stroke={state === 'warning' ? '#F59E0B' : state === 'success' ? '#10B981' : '#EF4444'}
            strokeOpacity={state === 'warning' || state === 'error' ? 0.78 : 0.35}
            strokeWidth="1.35"
          />

          {/* Visor Glint */}
          <path
            d="M 41 56 Q 53 53.5 67 55"
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.16"
            strokeWidth="1.8"
            strokeLinecap="round"
          />

          {/* Expressive Eyes & Mouth */}
          <motion.g
            animate={{ x: expr.gazeX, y: expr.gazeY }}
            transition={{ duration: prefersReduced ? 0 : 0.2, ease: AGNES_EASE }}
          >
            {renderVisorEye(
              48.5,
              66.5,
              expr.leftEyeMode,
              expr.eyeColor,
              blinking,
              'left',
              isCompact,
              prefersReduced,
            )}
            {renderVisorEye(
              71.5,
              66.5,
              expr.rightEyeMode,
              expr.eyeColor,
              blinking,
              'right',
              isCompact,
              prefersReduced,
            )}
            {renderMouth(expr.mouthMode, expr.eyeColor)}
          </motion.g>

          {/* Hard-Hat Crown */}
          <path
            d="M 27 48 C 27 27.5, 41 16, 60 16 C 79 16, 93 27.5, 93 48 Z"
            fill={`url(#helmetGrad-${uid})`}
            stroke={outlineStroke}
            strokeWidth="1.8"
          />
          <path
            d="M 28.5 47 C 28.5 28.5, 42 17.5, 60 17.5 C 78 17.5, 91.5 28.5, 91.5 47 Z"
            fill={`url(#helmetDots-${uid})`}
          />

          {/* Central Structural Safety Ridge */}
          <path
            d="M 52.5 45 L 54.5 18.5 C 56 15.8, 64 15.8, 65.5 18.5 L 67.5 45 Z"
            fill="#F8FAFC"
            fillOpacity="0.95"
            stroke={outlineStroke}
            strokeWidth="1.4"
          />
          <circle cx="60" cy="24" r="1.45" fill="#DC2626" />
          <circle cx="60" cy="29.5" r="1.45" fill="#18181B" />
          <circle cx="60" cy="35" r="1.45" fill="#10B981" />

          {/* Swept Hard-Hat Brim */}
          <path
            d="M 19.5 48.5 C 28 44, 43 42.5, 60 42.5 C 77 42.5, 92 44, 100.5 48.5 C 102 49.4, 101.2 52.5, 98 52.8 C 84 51.2, 72 50.6, 60 50.6 C 48 50.6, 36 51.2, 22 52.8 C 18.8 52.5, 18 49.4, 19.5 48.5 Z"
            fill={`url(#brimGrad-${uid})`}
            stroke={outlineStroke}
            strokeWidth="1.7"
          />

          {/* Thinking State Processing Dots */}
          {expr.showProcessingDots && (
            <g>
              {[
                { cx: 50, color: '#38BDF8', delay: 0 },
                { cx: 60, color: '#F8FAFC', delay: 0.16 },
                { cx: 70, color: '#EF4444', delay: 0.32 },
              ].map((dot) => (
                <motion.circle
                  key={dot.cx}
                  cx={dot.cx}
                  cy="9"
                  r="2.4"
                  fill={dot.color}
                  animate={
                    prefersReduced
                      ? { opacity: 0.9 }
                      : { y: [0, -3.5, 0], opacity: [0.45, 1, 0.45] }
                  }
                  transition={
                    prefersReduced
                      ? undefined
                      : {
                          duration: 0.9,
                          delay: dot.delay,
                          repeat: Infinity,
                          ease: 'easeInOut',
                        }
                  }
                />
              ))}
            </g>
          )}

          {/* Warning / Error Beacon */}
          {expr.showAlertHalo && (
            <motion.circle
              cx="60"
              cy="9.5"
              r="3.2"
              fill={state === 'warning' ? '#F59E0B' : '#F43F5E'}
              animate={prefersReduced ? { opacity: 1 } : { scale: [1, 1.28, 1], opacity: [0.7, 1, 0.7] }}
              transition={
                prefersReduced ? undefined : { duration: 1.4, repeat: Infinity, ease: 'easeInOut' }
              }
              style={{ transformOrigin: '60px 9.5px' }}
            />
          )}
        </motion.g>
      </motion.g>
    </svg>
  );

  const labelText = ariaLabel || `Agnes worksite guide — ${meta.label}`;

  return (
    <MotionConfig reducedMotion="user">
      <div className={`inline-flex flex-col items-center ${className}`}>
        {onClick ? (
          <button
            type="button"
            onClick={onClick}
            onPointerEnter={() => setIsHovered(true)}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            aria-label={labelText}
            className="relative inline-flex items-center justify-center rounded-2xl focus-visible:outline-2 focus-visible:outline-red-500 focus-visible:outline-offset-2 cursor-pointer transition-transform duration-150 hover:scale-[1.03] active:scale-[0.98]"
          >
            {svgContent}
          </button>
        ) : (
          <div
            role="img"
            aria-label={labelText}
            onPointerEnter={() => interactive && setIsHovered(true)}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            className="relative inline-flex items-center justify-center"
          >
            {svgContent}
          </div>
        )}

        {showStateCaption && (
          <span
            className={`mt-1.5 text-[11px] font-mono font-medium tracking-wide ${
              theme === 'light' ? 'text-zinc-600' : 'text-zinc-400'
            }`}
          >
            {meta.label}
          </span>
        )}
      </div>
    </MotionConfig>
  );
}
