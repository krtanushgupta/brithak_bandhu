import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { AccountRole } from '../types';
import { checkTwilioVerifyOtpApi, sendTwilioVerifyOtpApi } from '../services/apiClient';
import { OtpDigitInput } from './ui/OtpDigitInput';
import { BB_EASE } from './ui/MotionPrimitives';

export interface VerifiedPhoneState {
  phoneE164: string;
  maskedPhone: string;
  verifiedAt: string;
  verificationToken?: string;
  source: 'twilio_verify' | 'firebase_phone_auth';
}

interface TwilioVerifyOtpCardProps {
  theme: 'light' | 'glass';
  role: AccountRole;
  required?: boolean;
  phone: string;
  onPhoneChange: (phone: string) => void;
  preVerifiedPhone?: string | null;
  verifiedState: VerifiedPhoneState | null;
  onVerifiedChange: (state: VerifiedPhoneState | null) => void;
  twilioVerifyConfigured?: boolean;
}

function normalizePhonePreview(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) return cleaned;
  if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
  if (/^91[6-9]\d{9}$/.test(cleaned)) return `+${cleaned}`;
  return null;
}

export function TwilioVerifyOtpCard({
  theme,
  role,
  required = true,
  phone,
  onPhoneChange,
  preVerifiedPhone,
  verifiedState,
  onVerifiedChange,
  twilioVerifyConfigured,
}: TwilioVerifyOtpCardProps) {
  const [otpCode, setOtpCode] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [otpRequested, setOtpRequested] = useState(false);
  const [maskedTarget, setMaskedTarget] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const normalizedInput = normalizePhonePreview(phone);
  const preVerifiedNormalized = preVerifiedPhone ? normalizePhonePreview(preVerifiedPhone) : null;
  const matchesPreVerified = Boolean(
    preVerifiedNormalized && normalizedInput && preVerifiedNormalized === normalizedInput,
  );

  // Sync Firebase-authenticated phone automatically if exact E.164 match
  useEffect(() => {
    if (matchesPreVerified && preVerifiedNormalized) {
      if (
        !verifiedState ||
        verifiedState.phoneE164 !== preVerifiedNormalized ||
        verifiedState.source !== 'firebase_phone_auth'
      ) {
        onVerifiedChange({
          phoneE164: preVerifiedNormalized,
          maskedPhone: `${'*'.repeat(Math.max(4, preVerifiedNormalized.length - 4))}${preVerifiedNormalized.slice(-4)}`,
          verifiedAt: new Date().toISOString(),
          source: 'firebase_phone_auth',
        });
      }
    }
  }, [matchesPreVerified, preVerifiedNormalized, verifiedState, onVerifiedChange]);

  const handlePhoneInputEdit = (nextRaw: string) => {
    onPhoneChange(nextRaw);
    setError(null);
    const nextNorm = normalizePhonePreview(nextRaw);
    if (verifiedState && verifiedState.phoneE164 !== nextNorm) {
      onVerifiedChange(null);
    }
    if (otpRequested) {
      setOtpRequested(false);
      setChallengeId(null);
      setOtpCode('');
      setStatusNotice(null);
    }
  };

  const handleSendOtp = async () => {
    setError(null);
    setStatusNotice(null);

    if (!normalizedInput) {
      setError('Enter a valid mobile number with country code (e.g., +91 9876543210).');
      return;
    }

    setSending(true);
    try {
      const res = await sendTwilioVerifyOtpApi({
        phone: normalizedInput,
        purpose: 'registration',
        role,
      });
      onPhoneChange(res.phoneE164);
      setChallengeId(res.challengeId);
      setMaskedTarget(res.maskedPhone);
      setOtpRequested(true);
      setOtpCode('');
      setStatusNotice(
        res.message ||
          `Verification SMS requested for ${res.maskedPhone}. Enter the 6-digit code to verify.`,
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to send OTP via Twilio Verify right now.';
      setError(msg);
    } finally {
      setSending(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError(null);
    if (!normalizedInput) {
      setError('Enter a valid E.164 phone number before verifying.');
      return;
    }
    if (!/^\d{6}$/.test(otpCode)) {
      setError('Enter the complete 6-digit verification code sent by SMS.');
      return;
    }

    setVerifying(true);
    try {
      const res = await checkTwilioVerifyOtpApi({
        phone: normalizedInput,
        code: otpCode,
        challengeId: challengeId || undefined,
        purpose: 'registration',
        role,
      });

      // Strict check: only accept when backend confirms Twilio Verify APPROVED status
      if (!res.verified || res.status !== 'approved' || !res.verificationToken) {
        setError('Verification was not approved. Check the code and try again.');
        return;
      }

      onVerifiedChange({
        phoneE164: res.phoneE164,
        maskedPhone: res.maskedPhone,
        verifiedAt: res.verifiedAt,
        verificationToken: res.verificationToken,
        source: 'twilio_verify',
      });
      setOtpRequested(false);
      setOtpCode('');
      setStatusNotice(null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired verification code.');
    } finally {
      setVerifying(false);
    }
  };

  const handleResetVerifiedPhone = () => {
    onVerifiedChange(null);
    setOtpRequested(false);
    setChallengeId(null);
    setOtpCode('');
    setStatusNotice(null);
    setError(null);
  };

  const isLight = theme === 'light';
  const isVerified = Boolean(verifiedState);

  const cardShellClass = isLight
    ? 'rounded-2xl bg-white border border-[#101015]/12 p-5 sm:p-6 shadow-[0_8px_24px_rgba(16,16,21,0.05)] space-y-4'
    : 'rounded-2xl bb-glass-dark border border-white/[0.12] p-5 sm:p-6 space-y-4';

  return (
    <div className={cardShellClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck
              className={`w-4 h-4 ${isLight ? 'text-red-700' : 'text-red-400'}`}
              aria-hidden="true"
            />
            <span
              className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${
                isLight ? 'text-red-700' : 'text-red-400'
              }`}
            >
              Twilio Verify Phone Check {required ? '· Required' : '· Optional'}
            </span>
          </div>
          <p
            className={`text-xs leading-relaxed ${
              isLight ? 'text-zinc-600' : 'text-zinc-400'
            }`}
          >
            {isVerified
              ? 'Your phone number is verified and ready for registration.'
              : 'Verify your mobile number via 6-digit SMS OTP before creating your account.'}
          </p>
        </div>

        {isVerified && (
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
              isLight ? 'text-emerald-700' : 'text-emerald-400'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Phone Verified</span>
          </span>
        )}
      </div>

      {twilioVerifyConfigured === false && !isVerified && (
        <div
          className={`p-3 rounded-xl text-xs leading-relaxed flex items-start gap-2.5 ${
            isLight
              ? 'bg-amber-50 border border-amber-200 text-amber-900'
              : 'bg-amber-500/10 border border-amber-500/30 text-amber-200'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Twilio Verify Service credentials (<code>TWILIO_VERIFY_SERVICE_SID</code>) are not yet
            configured on the server. Add them to server environment variables to deliver live SMS
            OTPs.
          </span>
        </div>
      )}

      <AnimatePresence mode="wait">
        {isVerified && verifiedState ? (
          <motion.div
            key="verified"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: BB_EASE }}
            className={`rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              isLight
                ? 'bg-emerald-50/90 border border-emerald-200/90'
                : 'bg-emerald-500/10 border border-emerald-400/30'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-400'
                }`}
              >
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p
                  className={`font-mono text-sm font-bold tabular-nums ${
                    isLight ? 'text-emerald-950' : 'text-white'
                  }`}
                >
                  {verifiedState.phoneE164}
                </p>
                <p
                  className={`text-xs ${
                    isLight ? 'text-emerald-800' : 'text-emerald-300/90'
                  }`}
                >
                  {verifiedState.source === 'firebase_phone_auth'
                    ? 'Verified via Firebase Phone Auth session'
                    : 'Approved via Twilio Verify SMS OTP'}
                </p>
              </div>
            </div>

            {verifiedState.source !== 'firebase_phone_auth' && (
              <button
                type="button"
                onClick={handleResetVerifiedPhone}
                className={`text-xs font-semibold underline shrink-0 self-start sm:self-center cursor-pointer ${
                  isLight
                    ? 'text-zinc-700 hover:text-[#101015]'
                    : 'text-zinc-300 hover:text-[#FBF8F1]'
                }`}
              >
                Change number
              </button>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="unverified"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: BB_EASE }}
            className="space-y-4"
          >
            {/* Phone Input + Send OTP Action */}
            <div className="space-y-1.5">
              <label
                htmlFor="bb-registration-phone"
                className={`block text-xs font-semibold ${
                  isLight ? 'text-zinc-700' : 'text-zinc-300'
                }`}
              >
                Mobile Number (E.164 format, e.g. +919876543210)
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Phone
                    className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${
                      isLight ? 'text-zinc-400' : 'text-zinc-500'
                    }`}
                  />
                  <input
                    id="bb-registration-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    maxLength={24}
                    value={phone}
                    onChange={(e) => handlePhoneInputEdit(e.target.value)}
                    placeholder="+91 9876543210"
                    className={`w-full pl-10 pr-3.5 py-3 rounded-xl text-sm font-mono ${
                      isLight
                        ? 'bb-glass-light-input text-[#101015] placeholder:text-zinc-400'
                        : 'bb-glass-dark-input text-[#FBF8F1] placeholder:text-zinc-500'
                    }`}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={sending || verifying}
                  className={`min-h-[46px] px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    isLight
                      ? 'bg-red-700 hover:bg-red-800 text-white shadow-xs'
                      : 'bg-red-600 hover:bg-red-500 text-white'
                  }`}
                >
                  {sending ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending...</span>
                    </>
                  ) : otpRequested ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Resend OTP</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Send OTP</span>
                    </>
                  )}
                </button>
              </div>
              {normalizedInput && phone.trim() !== normalizedInput && (
                <p
                  className={`text-[11px] font-mono ${
                    isLight ? 'text-zinc-500' : 'text-zinc-400'
                  }`}
                >
                  Normalized E.164: {normalizedInput}
                </p>
              )}
            </div>

            {statusNotice && (
              <div
                role="status"
                className={`p-3 rounded-xl text-xs leading-relaxed ${
                  isLight
                    ? 'bg-zinc-900/[0.04] border border-zinc-900/10 text-zinc-700'
                    : 'bg-white/[0.05] border border-white/[0.12] text-zinc-200'
                }`}
              >
                {statusNotice}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className={`p-3 rounded-xl text-xs leading-relaxed flex items-start gap-2 ${
                  isLight
                    ? 'bg-red-50 border border-red-200 text-red-800'
                    : 'bg-red-950/60 border border-red-500/40 text-red-200'
                }`}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* 6-Digit OTP Entry Panel */}
            <AnimatePresence>
              {otpRequested && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.28, ease: BB_EASE }}
                  className="overflow-hidden"
                >
                  <div
                    className={`pt-4 mt-1 border-t space-y-4 ${
                      isLight ? 'border-zinc-900/10' : 'border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          isLight ? 'text-zinc-800' : 'text-zinc-200'
                        }`}
                      >
                        Enter 6-digit SMS OTP {maskedTarget ? `sent to ${maskedTarget}` : ''}
                      </span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isLight ? 'text-zinc-500' : 'text-zinc-400'
                        }`}
                      >
                        Ready to resend
                      </span>
                    </div>

                    <OtpDigitInput
                      value={otpCode}
                      onChange={(val) => {
                        setOtpCode(val);
                        if (error) setError(null);
                      }}
                      disabled={verifying}
                      theme={theme}
                      idPrefix={`reg-${role}`}
                      autoFocus
                    />

                    <button
                      type="button"
                      onClick={handleVerifyOtp}
                      disabled={verifying || otpCode.length !== 6}
                      className={`w-full min-h-[46px] py-3 px-4 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        isLight
                          ? 'bg-zinc-950 hover:bg-red-700 text-white'
                          : 'bg-red-600 text-white hover:bg-red-500'
                      }`}
                    >
                      {verifying ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Checking with Twilio Verify...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-4 h-4" />
                          <span>Verify 6-Digit Code</span>
                        </>
                      )}
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
