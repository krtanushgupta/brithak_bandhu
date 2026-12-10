import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Building2, HardHat, Loader2, LogOut, UserCheck, Users } from 'lucide-react';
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
import { AgnesFloatingCompanion, useAgnesHoverContext } from '../components/agnes';
import { useVisualEra } from '../hooks/useVisualEra';
import {
  validateBoundedText,
  validateDailyWageInr,
  validateIndianPhoneE164,
} from '../utils/smartFormValidation';

type OnboardingPersonaChoice = 'skilled_worker' | 'dihadi_worker' | 'contractor' | 'builder';

export function OnboardingPage() {
  const { firebaseUser, logout, refreshAccount, configStatus } = useAuth();
  const { era } = useVisualEra();
  const hoverCtx = useAgnesHoverContext();
  const [personaChoice, setPersonaChoice] = useState<OnboardingPersonaChoice>('skilled_worker');
  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [organization, setOrganization] = useState('');
  const [trade, setTrade] = useState('Structural Steel & Bar Bending');
  const [skillsInput, setSkillsInput] = useState('Rebar Tying, Stirrup Bending, Blueprint Reading');
  const [experienceYears, setExperienceYears] = useState('5');
  const [workProfileSummary, setWorkProfileSummary] = useState('');
  const [dailyWageInr, setDailyWageInr] = useState('950');
  const [phone, setPhone] = useState(firebaseUser?.phoneNumber || '+91');
  const [city, setCity] = useState('Bengaluru');
  const [verifiedPhone, setVerifiedPhone] = useState<VerifiedPhoneState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const role: AccountRole =
    personaChoice === 'builder'
      ? 'builder'
      : personaChoice === 'contractor'
        ? 'contractor'
        : 'worker';
  const isDihadiMode = personaChoice === 'dihadi_worker';

  const nameValidation = useMemo(
    () => validateBoundedText(displayName, 'Full name', 2, 100),
    [displayName],
  );
  const orgValidation = useMemo(
    () =>
      role !== 'worker'
        ? validateBoundedText(
            organization,
            role === 'builder' ? 'Company name' : 'Contracting firm',
            2,
            120,
          )
        : null,
    [organization, role],
  );
  const wageValidation = useMemo(
    () => (role === 'worker' ? validateDailyWageInr(dailyWageInr) : null),
    [dailyWageInr, role],
  );
  const phoneValidation = useMemo(() => validateIndianPhoneE164(phone), [phone]);

  if (!firebaseUser) return null;

  const isWorkerLight = role === 'worker';
  const requiresPhoneOtp = role === 'worker' || role === 'contractor';

  const handleSelectPersona = (nextPersona: OnboardingPersonaChoice) => {
    if (nextPersona === personaChoice) return;
    const prevRole = role;
    const nextRole: AccountRole =
      nextPersona === 'builder'
        ? 'builder'
        : nextPersona === 'contractor'
          ? 'contractor'
          : 'worker';
    setPersonaChoice(nextPersona);
    setError(null);

    if (nextPersona === 'dihadi_worker') {
      setTrade('Daily-Wage Dihadi Helper (Zero-Profile)');
      setDailyWageInr('650');
    } else if (nextPersona === 'skilled_worker') {
      if (trade.toLowerCase().includes('dihadi')) {
        setTrade('Structural Steel & Bar Bending');
      }
      if (dailyWageInr === '650') {
        setDailyWageInr('950');
      }
    }

    // Reset Twilio Verify proof only if switching underlying AccountRole
    if (nextRole !== prevRole && verifiedPhone && verifiedPhone.source !== 'firebase_phone_auth') {
      setVerifiedPhone(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameValidation.valid) {
      setError(nameValidation.message || 'Please enter your full name.');
      hoverCtx?.setValidationReaction({
        fieldId: 'onboarding-name',
        state: 'error',
        message: nameValidation.message || 'Enter your full name to register.',
      });
      return;
    }

    if (role === 'worker' && wageValidation && !wageValidation.valid) {
      setError(wageValidation.message);
      hoverCtx?.setValidationReaction({
        fieldId: 'onboarding-wage',
        state: 'error',
        message: wageValidation.message,
      });
      return;
    }

    if (requiresPhoneOtp && !verifiedPhone) {
      setError(
        `Please verify your mobile number via 6-digit SMS OTP before completing ${
          isDihadiMode ? 'profile-less dihadi worker' : role
        } registration.`,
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

      const parsedSkills =
        role === 'worker' && !isDihadiMode
          ? skillsInput
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 15)
          : undefined;
      const parsedExp =
        role === 'worker' && !isDihadiMode
          ? Math.max(0, Math.min(60, Math.round(Number(experienceYears) || 0)))
          : undefined;

      await registerUserAccount({
        uid: firebaseUser.uid,
        displayName: displayName.trim(),
        email: firebaseUser.email || '',
        accountType: role,
        organization: isDihadiMode
          ? 'Daily-Wage Dihadi (Zero-Profile Instant Entry)'
          : role === 'worker'
            ? 'Independent Skilled Worker'
            : organization.trim() || 'Site Operations',
        trade:
          role === 'builder'
            ? 'Project Management'
            : isDihadiMode
              ? 'Daily-Wage Dihadi Helper (Zero-Profile)'
              : trade.trim() || 'General Construction',
        workerCategory:
          role === 'worker' ? (isDihadiMode ? 'profileless_dihadi' : 'skilled') : undefined,
        skills: parsedSkills,
        experienceYears: parsedExp,
        workProfileSummary:
          role === 'worker' && !isDihadiMode ? workProfileSummary.trim() : undefined,
        phone: trustedPhoneE164,
        phoneVerified,
        phoneVerifiedAt,
        phoneVerificationAttestation,
        city: city.trim() || 'Bengaluru',
        dailyWageInr: isDihadiMode ? Number(dailyWageInr) || 650 : Number(dailyWageInr) || 950,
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

              {/* Role Selection (4 Personas: Skilled Worker, Profile-Less Dihadi, Contractor, Builder) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    id: 'skilled_worker' as const,
                    label: 'Skilled Worker',
                    desc: 'Structured trade profile · verified wages, OTP shifts & receipts',
                    hover:
                      'Choose Skilled Worker for trades like Bar Bending, Masonry, or Electrical with structured skill rates and verified shift logs.',
                    icon: UserCheck,
                  },
                  {
                    id: 'dihadi_worker' as const,
                    label: 'Profile-Less Dihadi Worker',
                    desc: 'Zero-profile instant entry · name + phone OTP only, ₹650/day protected',
                    hover:
                      'Zero-profile daily-wage mode: no CV, no trade certificates, no long forms — still receives locked daily wages and Agnes support.',
                    icon: HardHat,
                  },
                  {
                    id: 'contractor' as const,
                    label: 'Contractor',
                    desc: 'CODE RED glass · crews, Attendance OTP & Razorpay payouts',
                    hover:
                      'Contractor command desk for managing both Skilled and Dihadi crews, issuing 6-digit Attendance OTPs, and settling wages.',
                    icon: Users,
                  },
                  {
                    id: 'builder' as const,
                    label: 'Builder',
                    desc: 'CODE RED glass · sites, permanent wage locks & Agnes audit',
                    hover:
                      'Builder oversight workspace for site registration, permanent shift wage locking, and neutral dispute resolution.',
                    icon: Building2,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = personaChoice === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectPersona(item.id)}
                      onMouseEnter={() =>
                        hoverCtx?.scheduleHoverExplanation({
                          id: `onboard-persona-${item.id}`,
                          title: item.label,
                          detail: item.hover,
                          state: item.id === 'dihadi_worker' ? 'greeting' : 'listening',
                        })
                      }
                      onMouseLeave={() =>
                        hoverCtx?.clearHoverExplanation(`onboard-persona-${item.id}`)
                      }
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

              {isDihadiMode && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300/70 text-amber-950 text-xs leading-relaxed">
                  <strong>Profile-Less Dihadi Fast-Track:</strong> No trade certificate, company
                  history, or lengthy profile required. Enter just your name and verify your mobile
                  number to start logging daily shifts with locked ₹650/day wage protection.
                </div>
              )}

              {/* Profile Fields with Real-Time Smart Validation */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className={`space-y-1.5 ${isDihadiMode ? 'sm:col-span-2' : ''}`}>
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
                    onChange={(e) => {
                      const val = e.target.value;
                      setDisplayName(val);
                      const check = validateBoundedText(val, 'Full name', 2, 100);
                      if (check.message) {
                        hoverCtx?.setValidationReaction({
                          fieldId: 'onboarding-name',
                          state: check.agnesState,
                          message: check.message,
                        });
                      } else {
                        hoverCtx?.clearValidationReaction('onboarding-name');
                      }
                    }}
                    onBlur={() => hoverCtx?.clearValidationReaction('onboarding-name')}
                    placeholder={isDihadiMode ? 'e.g., Sunil Paswan' : 'e.g., Ramesh Kumar Yadav'}
                    className={`w-full rounded-xl px-3.5 py-2.5 text-sm ${
                      isWorkerLight
                        ? 'bb-glass-light-input text-[#141417]'
                        : 'bb-glass-dark-input text-white'
                    }`}
                  />
                  {displayName.trim().length > 0 && nameValidation.message && (
                    <p
                      className={`text-[11px] ${
                        nameValidation.valid ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      {nameValidation.message}
                    </p>
                  )}
                </div>

                {!isDihadiMode && (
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
                )}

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
                      onChange={(e) => {
                        const val = e.target.value;
                        setOrganization(val);
                        const check = validateBoundedText(
                          val,
                          role === 'builder' ? 'Company name' : 'Contracting firm',
                          2,
                          120,
                        );
                        if (check.message) {
                          hoverCtx?.setValidationReaction({
                            fieldId: 'onboarding-org',
                            state: check.agnesState,
                            message: check.message,
                          });
                        } else {
                          hoverCtx?.clearValidationReaction('onboarding-org');
                        }
                      }}
                      onBlur={() => hoverCtx?.clearValidationReaction('onboarding-org')}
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
                    {organization.trim().length > 0 && orgValidation?.message && (
                      <p
                        className={`text-[11px] ${
                          orgValidation.valid ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {orgValidation.message}
                      </p>
                    )}
                  </div>
                )}

                {role !== 'builder' && !isDihadiMode && (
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

                {personaChoice === 'skilled_worker' && (
                  <>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-zinc-700">
                        Years of Field Experience
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={experienceYears}
                        onChange={(e) => setExperienceYears(e.target.value)}
                        placeholder="e.g., 5"
                        className="w-full bb-glass-light-input rounded-xl px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#141417]"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <label className="block text-xs font-semibold text-zinc-700">
                        Verified Trade Skills (comma-separated)
                      </label>
                      <input
                        type="text"
                        maxLength={240}
                        value={skillsInput}
                        onChange={(e) => setSkillsInput(e.target.value)}
                        placeholder="e.g., Rebar Tying, Stirrup Bending, Blueprint Reading, Welding"
                        className="w-full bb-glass-light-input rounded-xl px-3.5 py-2.5 text-sm text-[#141417] placeholder:text-zinc-400"
                      />
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {[
                          'Rebar Tying',
                          'Blueprint Reading',
                          'Slab Shuttering',
                          'Brick Masonry',
                          'Electrical Conduit',
                          'Safety Rigging',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              const current = skillsInput
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              if (!current.some((s) => s.toLowerCase() === preset.toLowerCase())) {
                                setSkillsInput([...current, preset].join(', '));
                              }
                            }}
                            className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-900/5 hover:bg-zinc-900/10 text-zinc-700 cursor-pointer transition-colors"
                          >
                            + {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <label className="block text-xs font-semibold text-zinc-700">
                        Work Profile Summary (Optional)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={workProfileSummary}
                        onChange={(e) => setWorkProfileSummary(e.target.value)}
                        placeholder="e.g., High-rise RCC bar bending specialist across metro & commercial towers"
                        className="w-full bb-glass-light-input rounded-xl px-3.5 py-2.5 text-sm text-[#141417] placeholder:text-zinc-400"
                      />
                    </div>
                  </>
                )}

                {role === 'worker' && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <label
                      className={`block text-xs font-semibold ${
                        isWorkerLight ? 'text-zinc-700' : 'text-zinc-300'
                      }`}
                    >
                      {isDihadiMode
                        ? 'Agreed Daily Dihadi Wage (INR ₹)'
                        : 'Expected Daily Skilled Wage (INR ₹)'}
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={50000}
                      required
                      value={dailyWageInr}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDailyWageInr(val);
                        const check = validateDailyWageInr(val);
                        if (check.message) {
                          hoverCtx?.setValidationReaction({
                            fieldId: 'onboarding-wage',
                            state: check.agnesState,
                            message: check.message,
                          });
                        } else {
                          hoverCtx?.clearValidationReaction('onboarding-wage');
                        }
                      }}
                      onBlur={() => hoverCtx?.clearValidationReaction('onboarding-wage')}
                      className="w-full bb-glass-light-input rounded-xl px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#141417]"
                    />
                    {wageValidation?.message && (
                      <p
                        className={`text-[11px] ${
                          wageValidation.severity === 'error'
                            ? 'text-rose-700'
                            : wageValidation.severity === 'warning'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {wageValidation.message}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Mandatory Twilio Verify Phone OTP Verification Card */}
              <div className="space-y-1.5">
                <TwilioVerifyOtpCard
                  theme={isWorkerLight ? 'light' : 'glass'}
                  role={role}
                  required={requiresPhoneOtp}
                  phone={phone}
                  onPhoneChange={(nextPhone) => {
                    setPhone(nextPhone);
                    const check = validateIndianPhoneE164(nextPhone);
                    hoverCtx?.setValidationReaction({
                      fieldId: 'onboarding-phone',
                      state: check.agnesState,
                      message: check.message,
                    });
                  }}
                  preVerifiedPhone={firebaseUser.phoneNumber}
                  verifiedState={verifiedPhone}
                  onVerifiedChange={setVerifiedPhone}
                  twilioVerifyConfigured={configStatus?.twilioVerifyConfigured}
                />
                {phone.trim().length > 3 && !verifiedPhone && phoneValidation.message && (
                  <p
                    className={`text-[11px] px-1 ${
                      phoneValidation.severity === 'error'
                        ? isWorkerLight
                          ? 'text-rose-700'
                          : 'text-rose-400'
                        : phoneValidation.severity === 'warning'
                          ? isWorkerLight
                            ? 'text-amber-700'
                            : 'text-amber-300'
                          : isWorkerLight
                            ? 'text-emerald-700'
                            : 'text-emerald-400'
                    }`}
                  >
                    {phoneValidation.message}
                  </p>
                )}
              </div>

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
                    <span>
                      Continue to{' '}
                      {isDihadiMode
                        ? 'Profile-Less Dihadi Portal'
                        : `${role.charAt(0).toUpperCase() + role.slice(1)} Dashboard`}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </MagneticButton>
            </form>
          </DotMatrixSurface>
        </motion.div>
      </main>

      <AgnesFloatingCompanion
        state={
          error
            ? 'error'
            : verifiedPhone
              ? 'success'
              : wageValidation?.severity === 'warning' || phoneValidation.severity === 'warning'
                ? 'warning'
                : 'idle'
        }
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
