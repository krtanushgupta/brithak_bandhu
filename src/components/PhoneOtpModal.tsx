import React, { useEffect, useState } from 'react';
import { ArrowRight, Loader2, Phone, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { OtpDigitInput } from './ui/OtpDigitInput';

interface PhoneOtpModalProps {
  open: boolean;
  onClose: () => void;
}

const RECAPTCHA_CONTAINER_ID = 'bb-phone-recaptcha-container';

export function PhoneOtpModal({ open, onClose }: PhoneOtpModalProps) {
  const {
    sendPhoneLoginOtp,
    verifyPhoneLoginOtp,
    resetPhoneLoginFlow,
    signInWithGoogle,
    phoneOtpPending,
    phoneOtpMasked,
    authError,
    clearAuthError,
  } = useAuth();

  const [phoneInput, setPhoneInput] = useState('+91');
  const [otpInput, setOtpInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        resetPhoneLoginFlow();
        setLocalError(null);
        setOtpInput('');
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose, resetPhoneLoginFlow]);

  if (!open) return null;

  const activeError = localError || authError;

  const handleClose = () => {
    if (busy) return;
    resetPhoneLoginFlow();
    setLocalError(null);
    setOtpInput('');
    onClose();
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    try {
      await sendPhoneLoginOtp(phoneInput.trim(), RECAPTCHA_CONTAINER_ID);
      setOtpInput('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to send login OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (busy) return;
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    try {
      await sendPhoneLoginOtp(phoneInput.trim(), RECAPTCHA_CONTAINER_ID);
      setOtpInput('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to resend login OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    setBusy(true);
    try {
      await verifyPhoneLoginOtp(otpInput.trim());
      setOtpInput('');
      onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Invalid or expired OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangeNumber = () => {
    resetPhoneLoginFlow();
    setLocalError(null);
    setOtpInput('');
  };

  const handleSwitchToGoogle = async () => {
    handleClose();
    await signInWithGoogle();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0C0C10]/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="phone-otp-modal-title"
    >
      <div className="relative w-full max-w-md bg-[#FAF9F6] text-zinc-950 border border-zinc-900/15 rounded-2xl shadow-[0_24px_70px_rgba(7,7,11,0.45)] overflow-hidden">
        <div
          className="h-[3px] w-full bb-crimson-gradient"
          aria-hidden="true"
        />

        <div className="p-6 sm:p-7 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.14em] uppercase text-red-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Firebase Phone Auth</span>
              </div>
              <h2
                id="phone-otp-modal-title"
                className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-zinc-950"
              >
                {phoneOtpPending ? 'Enter 6-digit login OTP' : 'Sign in with Phone OTP'}
              </h2>
              <p className="text-xs sm:text-[13px] text-zinc-600 leading-relaxed">
                {phoneOtpPending
                  ? `Enter the single-use verification code sent by SMS to ${phoneOtpMasked || 'your phone'}.`
                  : 'Verify your mobile number via SMS before your Bhritak Bandhu session is created.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close phone sign-in"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-950 hover:bg-zinc-900/5 transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {activeError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-[13px] text-rose-900 leading-relaxed"
            >
              {activeError}
            </div>
          )}

          {!phoneOtpPending ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="bb-login-phone"
                  className="block text-xs font-semibold text-zinc-700"
                >
                  Mobile Number (with country code)
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="bb-login-phone"
                    type="tel"
                    required
                    autoComplete="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="+91 9876543210"
                    className="w-full pl-10 pr-3.5 py-3 bg-white border border-zinc-900/15 focus:border-red-700 rounded-xl text-sm font-mono text-zinc-950 focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-zinc-500">
                  Protected by Firebase Phone Authentication and reCAPTCHA verification.
                </p>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 px-4 bg-red-700 hover:bg-red-800 disabled:opacity-55 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Sending SMS OTP...</span>
                  </>
                ) : (
                  <>
                    <span>Send Login OTP</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="space-y-2.5">
                <span className="block text-xs font-semibold text-zinc-700">
                  6-Digit SMS Verification Code
                </span>
                <OtpDigitInput
                  value={otpInput}
                  onChange={(val) => {
                    setOtpInput(val);
                    if (localError) setLocalError(null);
                  }}
                  disabled={busy}
                  theme="light"
                  idPrefix="login-otp"
                  autoFocus
                />
              </div>

              <button
                type="submit"
                disabled={busy || otpInput.length !== 6}
                className="w-full py-3 px-4 bg-zinc-950 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying OTP...</span>
                  </>
                ) : (
                  <span>Verify OTP &amp; Sign In</span>
                )}
              </button>

              <div className="flex items-center justify-between pt-1 text-xs">
                <button
                  type="button"
                  onClick={handleChangeNumber}
                  disabled={busy}
                  className="text-zinc-600 hover:text-zinc-950 underline cursor-pointer"
                >
                  Change number
                </button>
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 font-medium text-red-700 hover:text-red-800 disabled:text-zinc-400 cursor-pointer disabled:cursor-not-allowed"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Resend OTP</span>
                </button>
              </div>
            </form>
          )}

          {/* Dedicated invisible reCAPTCHA mount node for Firebase Phone Auth */}
          <div id={RECAPTCHA_CONTAINER_ID} />

          <div className="pt-4 border-t border-zinc-900/10 flex items-center justify-between gap-3 text-xs text-zinc-600">
            <span>Prefer Google account sign-in?</span>
            <button
              type="button"
              onClick={handleSwitchToGoogle}
              className="font-semibold text-zinc-950 hover:text-red-700 transition-colors cursor-pointer"
            >
              Continue with Google →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
