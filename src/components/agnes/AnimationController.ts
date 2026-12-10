import type { TargetAndTransition, Transition } from 'motion/react';
import type { AgnesState } from './types';

export const AGNES_EASE = [0.16, 1, 0.3, 1] as const;

export const AGNES_SPRING: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 22,
  mass: 0.9,
};

export interface AgnesMotionRig {
  body: TargetAndTransition;
  bodyTransition: Transition;
  head: TargetAndTransition;
  headTransition: Transition;
  rightArm: TargetAndTransition;
  rightArmTransition: Transition;
  leftArm: TargetAndTransition;
  leftArmTransition: Transition;
  shadow: TargetAndTransition;
  shadowTransition: Transition;
  auraOpacity: number[];
}

export function getAgnesMotionRig(state: AgnesState, isHovered: boolean): AgnesMotionRig {
  const hoverLift = isHovered ? -3 : 0;

  switch (state) {
    case 'greeting':
      return {
        body: {
          y: [0 + hoverLift, -5 + hoverLift, 0 + hoverLift],
          scale: [1, 1.025, 1],
        },
        bodyTransition: { duration: 1.6, repeat: Infinity, ease: 'easeInOut' },
        head: {
          rotate: [0, -6, 4, 0],
          y: [0, -1.5, 0],
        },
        headTransition: { duration: 1.8, repeat: Infinity, ease: 'easeInOut' },
        rightArm: {
          rotate: [-10, -42, -18, -38, -10],
          y: [0, -4, -2, -4, 0],
        },
        rightArmTransition: { duration: 1.4, repeat: Infinity, ease: 'easeInOut' },
        leftArm: {
          rotate: [0, 5, 0],
        },
        leftArmTransition: { duration: 1.6, repeat: Infinity, ease: 'easeInOut' },
        shadow: { scaleX: [1, 0.88, 1], opacity: [0.34, 0.22, 0.34] },
        shadowTransition: { duration: 1.6, repeat: Infinity, ease: 'easeInOut' },
        auraOpacity: [0.18, 0.34, 0.18],
      };

    case 'thinking':
      return {
        body: {
          y: [0 + hoverLift, -3 + hoverLift, 0 + hoverLift],
          scale: [1, 1.01, 1],
        },
        bodyTransition: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' },
        head: {
          rotate: [-7, -4, -8, -7],
          y: [0, -1, 0],
        },
        headTransition: { duration: 2.4, repeat: Infinity, ease: 'easeInOut' },
        rightArm: { rotate: [0, -8, 0] },
        rightArmTransition: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' },
        leftArm: { rotate: [0, 8, 0] },
        leftArmTransition: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' },
        shadow: { scaleX: [1, 0.92, 1], opacity: [0.3, 0.24, 0.3] },
        shadowTransition: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' },
        auraOpacity: [0.22, 0.42, 0.22],
      };

    case 'success':
      return {
        body: {
          y: [0 + hoverLift, -8 + hoverLift, -2 + hoverLift, 0 + hoverLift],
          scale: [1, 1.045, 1.01, 1],
        },
        bodyTransition: { duration: 1.35, repeat: Infinity, repeatDelay: 0.6, ease: 'easeInOut' },
        head: {
          rotate: [0, 4, -3, 0],
          y: [0, -2, 0],
        },
        headTransition: { duration: 1.35, repeat: Infinity, repeatDelay: 0.6, ease: 'easeInOut' },
        rightArm: { rotate: [0, -34, -22, 0], y: [0, -4, 0] },
        rightArmTransition: { duration: 1.35, repeat: Infinity, repeatDelay: 0.6, ease: 'easeInOut' },
        leftArm: { rotate: [0, 30, 18, 0], y: [0, -4, 0] },
        leftArmTransition: { duration: 1.35, repeat: Infinity, repeatDelay: 0.6, ease: 'easeInOut' },
        shadow: { scaleX: [1, 0.82, 0.94, 1], opacity: [0.34, 0.18, 0.28, 0.34] },
        shadowTransition: { duration: 1.35, repeat: Infinity, repeatDelay: 0.6, ease: 'easeInOut' },
        auraOpacity: [0.24, 0.48, 0.24],
      };

    case 'warning':
      return {
        body: {
          y: [0 + hoverLift, -2.5 + hoverLift, 0 + hoverLift],
          x: [0, -1.5, 1.5, 0],
        },
        bodyTransition: { duration: 2.1, repeat: Infinity, ease: 'easeInOut' },
        head: {
          rotate: [0, 3, -3, 0],
          y: [-1, 0, -1],
        },
        headTransition: { duration: 2.1, repeat: Infinity, ease: 'easeInOut' },
        rightArm: { rotate: [-6, -12, -6] },
        rightArmTransition: { duration: 1.8, repeat: Infinity, ease: 'easeInOut' },
        leftArm: { rotate: [6, 12, 6] },
        leftArmTransition: { duration: 1.8, repeat: Infinity, ease: 'easeInOut' },
        shadow: { scaleX: [1, 0.94, 1], opacity: [0.34, 0.26, 0.34] },
        shadowTransition: { duration: 2.1, repeat: Infinity, ease: 'easeInOut' },
        auraOpacity: [0.22, 0.44, 0.22],
      };

    case 'error':
      return {
        body: {
          x: [0, -3.5, 3.5, -2, 2, 0],
          y: [hoverLift, 1 + hoverLift, hoverLift],
        },
        bodyTransition: { duration: 0.9, repeat: Infinity, repeatDelay: 2.2, ease: 'easeInOut' },
        head: {
          rotate: [0, -5, 4, -2, 0],
          y: [1, 2, 1],
        },
        headTransition: { duration: 0.9, repeat: Infinity, repeatDelay: 2.2, ease: 'easeInOut' },
        rightArm: { rotate: [6, 10, 6] },
        rightArmTransition: { duration: 2.4, repeat: Infinity, ease: 'easeInOut' },
        leftArm: { rotate: [-6, -10, -6] },
        leftArmTransition: { duration: 2.4, repeat: Infinity, ease: 'easeInOut' },
        shadow: { scaleX: [1, 1.04, 1], opacity: [0.36, 0.42, 0.36] },
        shadowTransition: { duration: 2.4, repeat: Infinity, ease: 'easeInOut' },
        auraOpacity: [0.16, 0.34, 0.16],
      };

    case 'listening':
      return {
        body: {
          y: [0 + hoverLift, -3.5 + hoverLift, 0 + hoverLift],
          scale: [1.01, 1.03, 1.01],
        },
        bodyTransition: { duration: 2.0, repeat: Infinity, ease: 'easeInOut' },
        head: {
          rotate: [0, 2, 0, -2, 0],
          y: [-1, -2, -1],
        },
        headTransition: { duration: 2.6, repeat: Infinity, ease: 'easeInOut' },
        rightArm: { rotate: [-8, -14, -8] },
        rightArmTransition: { duration: 2.0, repeat: Infinity, ease: 'easeInOut' },
        leftArm: { rotate: [8, 14, 8] },
        leftArmTransition: { duration: 2.0, repeat: Infinity, ease: 'easeInOut' },
        shadow: { scaleX: [0.96, 0.9, 0.96], opacity: [0.3, 0.24, 0.3] },
        shadowTransition: { duration: 2.0, repeat: Infinity, ease: 'easeInOut' },
        auraOpacity: [0.22, 0.38, 0.22],
      };

    case 'idle':
    default:
      return {
        body: {
          y: [0 + hoverLift, -4 + hoverLift, 0 + hoverLift],
          scale: [1, 1.012, 1],
        },
        bodyTransition: { duration: 3.6, repeat: Infinity, ease: 'easeInOut' },
        head: {
          rotate: [0, 1.8, 0, -1.8, 0],
          y: [0, -0.8, 0],
        },
        headTransition: { duration: 5.2, repeat: Infinity, ease: 'easeInOut' },
        rightArm: { rotate: [0, -4, 0] },
        rightArmTransition: { duration: 3.6, repeat: Infinity, ease: 'easeInOut' },
        leftArm: { rotate: [0, 4, 0] },
        leftArmTransition: { duration: 3.6, repeat: Infinity, ease: 'easeInOut' },
        shadow: { scaleX: [1, 0.9, 1], opacity: [0.32, 0.22, 0.32] },
        shadowTransition: { duration: 3.6, repeat: Infinity, ease: 'easeInOut' },
        auraOpacity: [0.1, 0.2, 0.1],
      };
  }
}
