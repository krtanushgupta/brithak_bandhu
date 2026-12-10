import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Building2, HardHat, Loader2, LogOut, Users } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { registerUserAccount } from '../services/firestoreService';
import { confirmRegistrationPhoneProofApi } from '../services/apiClient';
import type { AccountRole } from '../types';
import {
  BB_EASE,
  DotMatrixSurface,
  GlassAmbientBackdrop,
  MagneticButton,
} from '../components/ui/MotionPrimitives';
import {
  TwilioVerifyOtpCard,
  type VerifiedPhoneState,
} from '../components/TwilioVerifyOtpCard';
import { AgnesFloatingCompanion } from '../components/agnes';
import { useVisualEra } from '../hooks/useVisualEra';

export function OnboardingPage() {
  const { firebaseUser, logout, refreshAccount, configStatus } = useAuth();
  const { era } = useVisualEra();
  const [role, setRole] = useState<AccountRole>('worker');
  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [organization, setOrganization] = useState('');
  const [trade, setTrade] = useState('Masonry & Civil');
  const [dailyWageInr, setDailyWageInr] = useState('750');
  const [phone, setPhone] = useState(firebaseUser?.phoneNumber || '+91');
  const [city, setCity] = useState('Bengaluru');
  const [verifiedPhone, setVerifiedPhone] = useState<VerifiedPhoneState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!firebaseUser) return null;

  const isWorkerLight = role === 'worker';
  const requiresPhoneOtp = role === 'worker' || role === 'contractor';

  const handleSelectRole = (nextRole: AccountRole) => {
    if (nextRole === role) return;
    setRole(nextRole);
    setError(null);
    // Reset Twilio Verify proof if switching role (proof is role-bound on the server),
    // keeping Firebase Phone Auth pre-verification intact.
    if (verifiedPhone && verifiedPhone.source !== 'firebase_phone_auth') {
      setVerifiedPhone(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError('Please enter your full name.');
      return;
    }

    if (requiresPhoneOtp && !verifiedPhone) {
      setError(
        `Please verify your mobile number via 6-digit SMS OTP before completing ${role} registration.`,
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      let trustedPhoneE164 = phone.trim();
      let phoneVerified = false;
      let phoneVerifiedAt = '';
      let phoneVerificationAttestation = '';

      // Server-side authoritative verification gate: never trust client React state alone.
      if (requiresPhoneOtp || verifiedPhone) {
        const serverProof = await confirmRegistrationPhoneProofApi({
          phone: verifiedPhone?.phoneE164 || phone.trim(),
          role,
          verificationToken: verifiedPhone?.verificationToken,
        });
        trustedPhoneE164 = serverProof.phoneE164;
        phoneVerified = serverProof.phoneVerified;
        phoneVerifiedAt = serverProof.phoneVerifiedAt;
        phoneVerificationAttestation = serverProof.phoneVerificationAttestation;
      }

      await registerUserAccount({
        uid: firebaseUser.uid,
        displayName: displayName.trim(),
        email: firebaseUser.email || '',
        accountType: role,
        organization:
          role === 'worker' ? 'Independent Worker' : organization.trim() || 'Site Operations',
        trade: role === 'builder' ? 'Project Management' : trade.trim() || 'General Construction',
        phone: trustedPhoneE164,
        phoneVerified,
        phoneVerifiedAt,
        phoneVerificationAttestation,
        city: city.trim(),
        dailyWageInr: Number(dailyWageInr) || 750,
      });
      await refreshAccount();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete registration.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-bb-era={isWorkerLight ? undefined : era}
      data-bb-worker-portal={isWorkerLight ? 'true' : undefined}
      className={`relative min-h-screen flex flex-col overflow-x-clip transition-colors duration-300 ${
        isWorkerLight ? 'bg-[#FAF9F6] text-zinc-950' : 'bg-[#07070B] text-zinc-100'
      }`}
    >
      <GlassAmbientBackdrop theme={isWorkerLight ? 'light' : 'dark'} />

      <header
        className={`relative z-20 px-6 h-16 flex items-center justify-between border-b transition-colors ${
          isWorkerLight
            ? 'bg-[#FAF9F6]/92 backdrop-blur-xl border-zinc-900/[0.08]'
            : 'bb-glass-dark-subtle border-white/[0.08]'
        }`}
      >
        <span
          className={`font-display text-lg font-extrabold tracking-tight ${
            isWorkerLight ? 'text-zinc-950' : 'text-white'
          }`}
        >
          Bhritak <span className={isWorkerLight ? 'text-red-700' : 'text-red-500'}>Bandhu</span>
        </span>
        <button
          type="button"
          onClick={logout}
          className={`inline-flex items-center gap-2 text-xs px-3 py-2 rounded-lg transition-colors cursor-pointer ${
            isWorkerLight
              ? 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/5'
              : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
          }`}
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center p-5 sm:p-8">
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.5, ease: BB_EASE }}
          className="max-w-2xl w-full"
        >
          <DotMatrixSurface
            theme={isWorkerLight ? 'light' : 'dark'}
            accent="crimson"
            className={`rounded-2xl p-6 sm:p-9 ${
              isWorkerLight ? 'bb-glass-light-elevated' : 'bb-glass-dark-elevated'
            }`}
          >
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-6 h-[2px] ${isWorkerLight ? 'bg-red-700' : 'bg-red-500'}`}
                    aria-hidden="true"
                  />
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-[0.16em] ${
                      isWorkerLight ? 'text-red-700' : 'text-red-400'
                    }`}
                  >
                    Verified Workspace Registration
                  </span>
                </div>
                <h1
                  className={`font-display text-2xl sm:text-3xl font-bold tracking-tight ${
                    isWorkerLight ? 'text-zinc-950' : 'text-white'
                  }`}
                >
                  Complete your Bhritak Bandhu profile
                </h1>
                <p
                  className={`text-sm leading-relaxed ${
                    isWorkerLight ? 'text-zinc-600' : 'text-zinc-400'
                  }`}
                >
                  Select your site role and verify your phone number via SMS OTP. Personal contact
                  details remain isolated in your private owner-only vault.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className={`p-3.5 rounded-xl text-sm ${
                    isWorkerLight
                      ? 'bg-rose-50 border border-rose-200 text-rose-900'
                      : 'bg-rose-950/60 border border-rose-500/40 text-rose-200'
                  }`}
                >
                  {error}
                </div>
              )}

              {/* Role Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    id: 'worker' as const,
                    label: 'Worker',
                    desc: 'Bright light portal · wages, attendance & receipts',
                    icon: HardHat,
                  },
                  {
                    id: 'contractor' as const,
                    label: 'Contractor',
                    desc: 'CODE RED glass · crews, OTP & Razorpay payouts',
                    icon: Users,
                  },
                  {
                    id: 'builder' as const,
                    label: 'Builder',
                    desc: 'CODE RED glass · projects, audits & compliance',
                    icon: Building2,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = role === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectRole(item.id)}
                      className={`p-4 rounded-xl border text-left transition-all duration-200 space-y-2 cursor-pointer ${
                        isWorkerLight
                          ? active
                            ? 'bg-white border-red-700 text-zinc-950 shadow-[0_10px_24px_rgba(185,28,28,0.1)]'
                            : 'bg-white/75 border-zinc-900/12 text-zinc-600 hover:bg-white hover:border-zinc-900/25'
                          : active
                            ? 'bb-glass-dark-crimson border-red-500/70 text-white shadow-[0_12px_28px_rgba(220,38,38,0.22)]'
                            : 'bg-white/[0.03] border-white/[0.09] text-zinc-400 hover:bg-white/[0.06] hover:border-white/[0.18] hover:text-zinc-200'
                      }`}
                    >
                      <Icon
                        className={`w-5 h-5 ${
                          active
                            ? isWorkerLight
                              ? 'text-red-700'
                              : 'text-red-400'
                            : 'text-zinc-400'
                        }`}
                      />
                      <div
                        className={`font-display text-base font-bold ${
                          isWorkerLight ? 'text-zinc-950' : 'text-white'
                        }`}
                      >
                        {item.label}
                      </div>
                      <div
                        className={`text-xs leading-snug ${
                          isWorkerLight ? 'text-zinc-600' : 'text-zinc-400'
                        }`}
                      >
                        {item.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Profile Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    className={`block text-xs font-semibold ${
                      isWorkerLight ? 'text-zinc-700' : 'text-zinc-300'
                    }`}
                  >
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className={`w-full rounded-xl px-3.5 py-2.5 text-sm ${
                      isWorkerLight
                        ? 'bb-glass-light-input text-[#141417]'
                        : 'bb-glass-dark-input text-white'
                    }`}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    className={`block text-xs font-semibold ${
                      isWorkerLight ? 'text-zinc-700' : 'text-zinc-300'
                    }`}
                  >
                    City / Region
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className={`w-full rounded-xl px-3.5 py-2.5 text-sm ${
                      isWorkerLight
                        ? 'bb-glass-light-input text-[#141417]'
                        : 'bb-glass-dark-input text-white'
                    }`}
                  />
                </div>

                {role !== 'worker' && (
                  <div className="space-y-1.5">
                    <label
                      className={`block text-xs font-semibold ${
                        isWorkerLight ? 'text-zinc-700' : 'text-zinc-300'
                      }`}
                    >
                      {role === 'builder' ? 'Company / Developer Name' : 'Contracting Firm Name'}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={organization}
                      onChange={(e) => setOrganization(e.target.value)}
                      placeholder={
                        role === 'builder'
                          ? 'e.g., Horizon Infra Pvt Ltd'
                          : 'e.g., Deshmukh Civil Works'
                      }
                      className={`w-full rounded-xl px-3.5 py-2.5 text-sm ${
                        isWorkerLight
                          ? 'bb-glass-light-input text-[#141417] placeholder:text-zinc-400'
                          : 'bb-glass-dark-input text-white placeholder:text-zinc-500'
                      }`}
                    />
                  </div>
                )}

                {role !== 'builder' && (
                  <div className="space-y-1.5">
                    <label
                      className={`block text-xs font-semibold ${
                        isWorkerLight ? 'text-zinc-700' : 'text-zinc-300'
                      }`}
                    >
                      {role === 'worker' ? 'Primary Skill / Trade' : 'Work Specialization'}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={trade}
                      onChange={(e) => setTrade(e.target.value)}
                      placeholder="e.g., Bar Bending, Masonry, Electrical"
                      className={`w-full rounded-xl px-3.5 py-2.5 text-sm ${
                        isWorkerLight
                          ? 'bb-glass-light-input text-[#141417] placeholder:text-zinc-400'
                          : 'bb-glass-dark-input text-white placeholder:text-zinc-500'
                      }`}
                    />
                  </div>
                )}

                {role === 'worker' && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <label
                      className={`block text-xs font-semibold ${
                        isWorkerLight ? 'text-zinc-700' : 'text-zinc-300'
                      }`}
                    >
                      Expected Daily Wage (INR ₹)
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={50000}
                      required
                      value={dailyWageInr}
                      onChange={(e) => setDailyWageInr(e.target.value)}
                      className="w-full bb-glass-light-input rounded-xl px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#141417]"
                    />
                  </div>
                )}
              </div>

              {/* Mandatory Twilio Verify Phone OTP Verification Card */}
              <TwilioVerifyOtpCard
                theme={isWorkerLight ? 'light' : 'glass'}
                role={role}
                required={requiresPhoneOtp}
                phone={phone}
                onPhoneChange={setPhone}
                preVerifiedPhone={firebaseUser.phoneNumber}
                verifiedState={verifiedPhone}
                onVerifiedChange={setVerifiedPhone}
                twilioVerifyConfigured={configStatus?.twilioVerifyConfigured}
              />

              <MagneticButton
                type="submit"
                disabled={submitting || (requiresPhoneOtp && !verifiedPhone)}
                className={`w-full min-h-[50px] py-3.5 px-5 disabled:opacity-45 font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed ${
                  isWorkerLight
                    ? 'bg-red-700 hover:bg-red-800 text-white shadow-[0_12px_28px_rgba(185,28,28,0.2)]'
                    : 'bg-red-600 hover:bg-red-500 text-white shadow-[0_12px_28px_rgba(220,38,38,0.28)]'
                }`}
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying &amp; Creating Workspace...</span>
                  </>
                ) : requiresPhoneOtp && !verifiedPhone ? (
                  <span>Verify Phone OTP Above to Continue</span>
                ) : (
                  <>
                    <span>Continue to {role.charAt(0).toUpperCase() + role.slice(1)} Dashboard</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </MagneticButton>
            </form>
          </DotMatrixSurface>
        </motion.div>
      </main>

      <AgnesFloatingCompanion
        state={error ? 'warning' : verifiedPhone ? 'success' : 'idle'}
        theme={isWorkerLight ? 'light' : 'dark'}
        role="guest"
        activeSection="onboarding"
        greetingText="Enter your mobile number in +91 E.164 format to complete Twilio Verify SMS registration."
        alertText={error}
        bottomOffsetClass="bottom-5"
      />
    </div>
  );
}
