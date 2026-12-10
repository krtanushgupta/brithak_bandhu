import { useEffect, useState } from 'react';
import type { AgnesState, AgnesStateMeta } from './types';

export const AGNES_STATE_META: Record<AgnesState, AgnesStateMeta> = {
  idle: {
    state: 'idle',
    label: 'Composed',
    shortNote: 'Neutral worksite guide monitoring authorized records',
    accentHex: '#EF4444',
    visorGlowHex: '#F8FAFC',
    shieldHex: '#DC2626',
  },
  greeting: {
    state: 'greeting',
    label: 'Welcome',
    shortNote: 'Ready to guide Builders, Contractors, and Workers',
    accentHex: '#F87171',
    visorGlowHex: '#FFFFFF',
    shieldHex: '#EF4444',
  },
  thinking: {
    state: 'thinking',
    label: 'Reviewing',
    shortNote: 'Cross-checking authorized site logs — no automated rulings',
    accentHex: '#38BDF8',
    visorGlowHex: '#E0F2FE',
    shieldHex: '#38BDF8',
  },
  success: {
    state: 'success',
    label: 'Verified',
    shortNote: 'Server verification and record alignment confirmed',
    accentHex: '#10B981',
    visorGlowHex: '#D1FAE5',
    shieldHex: '#10B981',
  },
  warning: {
    state: 'warning',
    label: 'Review Advised',
    shortNote: 'Discrepancy surfaced for human verification',
    accentHex: '#F59E0B',
    visorGlowHex: '#FEF3C7',
    shieldHex: '#F59E0B',
  },
  error: {
    state: 'error',
    label: 'Needs Attention',
    shortNote: 'Action could not complete — check details below',
    accentHex: '#F43F5E',
    visorGlowHex: '#FFE4E6',
    shieldHex: '#F43F5E',
  },
  listening: {
    state: 'listening',
    label: 'Listening',
    shortNote: 'Focused on your worksite question',
    accentHex: '#EF4444',
    visorGlowHex: '#FFFFFF',
    shieldHex: '#EF4444',
  },
};

export interface ExpressionSpec {
  eyeColor: string;
  leftEyeMode: 'open' | 'happy' | 'attentive' | 'concerned' | 'focused' | 'scan';
  rightEyeMode: 'open' | 'happy' | 'attentive' | 'concerned' | 'focused' | 'scan';
  mouthMode: 'calm' | 'smile' | 'happy' | 'neutral' | 'concerned' | 'listening';
  gazeX: number;
  gazeY: number;
  showProcessingDots: boolean;
  showAlertHalo: boolean;
  shieldGlyph: 'check' | 'alert' | 'pulse' | 'neutral';
}

export function getExpressionSpec(
  state: AgnesState,
  pointerGaze?: { x: number; y: number },
): ExpressionSpec {
  const gx = pointerGaze ? Math.max(-2.2, Math.min(2.2, pointerGaze.x)) : 0;
  const gy = pointerGaze ? Math.max(-1.6, Math.min(1.6, pointerGaze.y)) : 0;

  switch (state) {
    case 'greeting':
      return {
        eyeColor: '#F87171',
        leftEyeMode: 'happy',
        rightEyeMode: 'happy',
        mouthMode: 'smile',
        gazeX: gx * 0.5,
        gazeY: -0.4 + gy * 0.35,
        showProcessingDots: false,
        showAlertHalo: false,
        shieldGlyph: 'neutral',
      };
    case 'thinking':
      return {
        eyeColor: '#38BDF8',
        leftEyeMode: 'scan',
        rightEyeMode: 'scan',
        mouthMode: 'neutral',
        gazeX: 1.4,
        gazeY: -1.1,
        showProcessingDots: true,
        showAlertHalo: false,
        shieldGlyph: 'pulse',
      };
    case 'success':
      return {
        eyeColor: '#34D399',
        leftEyeMode: 'happy',
        rightEyeMode: 'happy',
        mouthMode: 'happy',
        gazeX: 0,
        gazeY: -0.5,
        showProcessingDots: false,
        showAlertHalo: false,
        shieldGlyph: 'check',
      };
    case 'warning':
      return {
        eyeColor: '#FBBF24',
        leftEyeMode: 'attentive',
        rightEyeMode: 'attentive',
        mouthMode: 'neutral',
        gazeX: gx * 0.4,
        gazeY: 0,
        showProcessingDots: false,
        showAlertHalo: true,
        shieldGlyph: 'alert',
      };
    case 'error':
      return {
        eyeColor: '#FB7185',
        leftEyeMode: 'concerned',
        rightEyeMode: 'concerned',
        mouthMode: 'concerned',
        gazeX: 0,
        gazeY: 0.7,
        showProcessingDots: false,
        showAlertHalo: true,
        shieldGlyph: 'alert',
      };
    case 'listening':
      return {
        eyeColor: '#FCA5A5',
        leftEyeMode: 'focused',
        rightEyeMode: 'focused',
        mouthMode: 'listening',
        gazeX: 0,
        gazeY: -0.2,
        showProcessingDots: false,
        showAlertHalo: false,
        shieldGlyph: 'pulse',
      };
    case 'idle':
    default:
      return {
        eyeColor: '#F8FAFC',
        leftEyeMode: 'open',
        rightEyeMode: 'open',
        mouthMode: 'calm',
        gazeX: gx,
        gazeY: gy,
        showProcessingDots: false,
        showAlertHalo: false,
        shieldGlyph: 'neutral',
      };
  }
}

/**
 * Natural, irregular blinking hook so Agnes feels attentive and calm.
 * Automatically disabled when reduced motion is active or compact size is used.
 */
export function useNaturalBlink(disabled = false): boolean {
  const [blinking, setBlinking] = useState(false);

  useEffect(() => {
    if (disabled) {
      setBlinking(false);
      return;
    }

    let timeoutId: number;
    let closeId: number;

    const scheduleBlink = () => {
      const nextDelay = 2800 + Math.floor(Math.random() * 3400);
      timeoutId = window.setTimeout(() => {
        setBlinking(true);
        closeId = window.setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 140);
      }, nextDelay);
    };

    scheduleBlink();
    return () => {
      window.clearTimeout(timeoutId);
      window.clearTimeout(closeId);
    };
  }, [disabled]);

  return blinking;
}
