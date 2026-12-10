import React, { useRef } from 'react';

interface OtpDigitInputProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  theme?: 'light' | 'glass';
  idPrefix?: string;
  autoFocus?: boolean;
}

const DIGITS = [0, 1, 2, 3, 4, 5] as const;

export function OtpDigitInput({
  value,
  onChange,
  disabled = false,
  theme = 'light',
  idPrefix = 'bb-otp',
  autoFocus = false,
}: OtpDigitInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const clean = value.replace(/\D/g, '').slice(0, 6);
  const chars = DIGITS.map((i) => clean[i] || '');

  const focusIndex = (idx: number) => {
    const clamped = Math.max(0, Math.min(5, idx));
    inputRefs.current[clamped]?.focus();
    inputRefs.current[clamped]?.select();
  };

  const handleChange = (index: number, raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '');
    if (!digitsOnly) {
      const next = chars.slice();
      next[index] = '';
      onChange(next.join(''));
      return;
    }

    // Handle multi-digit paste or iOS/Android SMS autofill into any cell
    if (digitsOnly.length > 1) {
      const merged = digitsOnly.slice(0, 6);
      onChange(merged);
      focusIndex(Math.min(5, merged.length - 1));
      return;
    }

    const next = chars.slice();
    next[index] = digitsOnly[0];
    onChange(next.join(''));
    if (index < 5) {
      focusIndex(index + 1);
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (chars[index]) {
        const next = chars.slice();
        next[index] = '';
        onChange(next.join(''));
      } else if (index > 0) {
        const next = chars.slice();
        next[index - 1] = '';
        onChange(next.join(''));
        focusIndex(index - 1);
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusIndex(index - 1);
    } else if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      focusIndex(index + 1);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    onChange(pasted);
    focusIndex(Math.min(5, pasted.length - 1));
  };

  const boxClass =
    theme === 'glass'
      ? 'w-11 h-12 sm:w-12 sm:h-14 rounded-xl text-center font-mono text-lg sm:text-xl font-bold tabular-nums text-white bg-[#12131B] border border-white/[0.16] focus:border-red-500 focus:bg-[#181924] focus:ring-2 focus:ring-red-500/30 focus:outline-none transition-all disabled:opacity-45'
      : 'w-11 h-12 sm:w-12 sm:h-14 rounded-xl text-center font-mono text-lg sm:text-xl font-bold tabular-nums text-zinc-950 bg-white border border-zinc-900/18 focus:border-red-700 focus:ring-2 focus:ring-red-600/20 focus:outline-none shadow-xs transition-all disabled:opacity-45';

  return (
    <div
      className="flex items-center justify-between gap-2 sm:gap-2.5"
      role="group"
      aria-label="6-digit SMS verification code"
    >
      {DIGITS.map((index) => (
        <input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el;
          }}
          id={`${idPrefix}-digit-${index}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          autoFocus={autoFocus && index === 0}
          maxLength={6}
          disabled={disabled}
          value={chars[index]}
          onChange={(e) => handleChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          aria-label={`Digit ${index + 1} of 6`}
          className={boxClass}
        />
      ))}
    </div>
  );
}
