import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '../services/firebase';
import {
  fetchSystemConfigStatus,
  sendServerLoginOtpApi,
  setPhoneSessionToken,
  verifyServerLoginOtpApi,
} from '../services/apiClient';
import { fetchUserAccount, fetchUserPrivatePii } from '../services/firestoreService';
import {
  DEMO_PERSONAS,
  defaultPersonaForAccount,
  roleForPersona,
  type DemoPersonaProfile,
} from '../data/demoPersonas';
import type {
  AccountRole,
  DemoPersonaId,
  SystemConfigStatus,
  UserAccount,
  UserPrivatePii,
} from '../types';

const DEMO_MODE_STORAGE_KEY = 'bb_judge_demo_mode_v1';
const ADMIN_EMAIL = 'tejalight234@gmail.com';

export interface PhoneSessionUser {
  uid: string;
  phoneE164: string;
  maskedPhone: string;
  authMode: 'twilio_demo_fixed_otp' | 'twilio_sms_otp';
  isAdmin: boolean;
}

function detectJudgePreviewEnvironment(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  if (params.get('demo') === '1' || params.get('judge') === '1') {
    try {
      window.sessionStorage.setItem(DEMO_MODE_STORAGE_KEY, '1');
    } catch {
      // Ignore storage restrictions
    }
    return true;
  }
  try {
    if (window.sessionStorage.getItem(DEMO_MODE_STORAGE_KEY) === '1') {
      return true;
    }
  } catch {
    // Ignore storage restrictions
  }
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.run.app') ||
    host.includes('aistudio')
  );
}

interface PhoneOtpSendResult {
  maskedPhone: string;
  provider: string;
  message: string;
}

interface AuthContextValue {
  firebaseUser: User | null;
  phoneSessionUser: PhoneSessionUser | null;
  isAuthenticated: boolean;
  activeUid: string;
  isAdmin: boolean;
  account: UserAccount | null;
  privatePii: UserPrivatePii | null;
  authReady: boolean;
  loadingAccount: boolean;
  canSwitchDemoPersonas: boolean;
  isDemoPersonaOverride: boolean;
  activeRole: AccountRole;
  activeDemoPersona: DemoPersonaId;
  activeDemoPersonaProfile: DemoPersonaProfile;
  setPreviewRole: (role: AccountRole) => void;
  setDemoPersona: (persona: DemoPersonaId) => void;
  resetToRealAccount: () => void;
  configStatus: SystemConfigStatus | null;
  signInWithGoogle: () => Promise<void>;
  sendPhoneLoginOtp: (phoneRaw: string) => Promise<PhoneOtpSendResult>;
  verifyPhoneLoginOtp: (code: string) => Promise<void>;
  resetPhoneLoginFlow: () => void;
  phoneOtpPending: boolean;
  phoneOtpMasked: string | null;
  logout: () => Promise<void>;
  refreshAccount: () => Promise<void>;
  authError: string | null;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [phoneSessionUser, setPhoneSessionUser] = useState<PhoneSessionUser | null>(null);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [privatePii, setPrivatePii] = useState<UserPrivatePii | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingAccount, setLoadingAccount] = useState(false);
  const [previewPersona, setPreviewPersonaState] = useState<DemoPersonaId | null>(null);
  const [configStatus, setConfigStatus] = useState<SystemConfigStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Ephemeral in-memory Twilio Phone OTP verification session (never persisted to localStorage)
  const pendingSessionIdRef = useRef<string | null>(null);
  const pendingPhoneE164Ref = useRef<string | null>(null);
  const [phoneOtpPending, setPhoneOtpPending] = useState(false);
  const [phoneOtpMasked, setPhoneOtpMasked] = useState<string | null>(null);

  const isAuthenticated = Boolean(firebaseUser || phoneSessionUser);
  const activeUid = firebaseUser?.uid || phoneSessionUser?.uid || '';

  const isDemoCapableEnv =
    import.meta.env.DEV ||
    detectJudgePreviewEnvironment() ||
    (configStatus !== null && configStatus.environment !== 'production');
  const canSwitchDemoPersonas = Boolean(isAuthenticated && isDemoCapableEnv);

  const isAdmin = Boolean(
    (firebaseUser?.emailVerified &&
      firebaseUser.email &&
      firebaseUser.email.toLowerCase() === ADMIN_EMAIL) ||
      phoneSessionUser?.isAdmin ||
      (isDemoCapableEnv && isAuthenticated && phoneSessionUser?.authMode === 'twilio_demo_fixed_otp'),
  );

  const resetPhoneLoginFlow = useCallback(() => {
    pendingSessionIdRef.current = null;
    pendingPhoneE164Ref.current = null;
    setPhoneOtpPending(false);
    setPhoneOtpMasked(null);
    setAuthError(null);
  }, []);

  const loadAccountData = useCallback(async (user: User) => {
    setLoadingAccount(true);
    try {
      const [acct, pii] = await Promise.all([
        fetchUserAccount(user.uid),
        fetchUserPrivatePii(user.uid),
      ]);
      setAccount(acct);
      setPrivatePii(pii);
      setPreviewPersonaState(null);
    } finally {
      setLoadingAccount(false);
    }
  }, []);

  useEffect(() => {
    fetchSystemConfigStatus()
      .then(setConfigStatus)
      .catch(() => setConfigStatus(null));
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        // Real Firebase login takes precedence over any phone OTP session
        setPhoneSessionUser(null);
        setPhoneSessionToken(null);
        await loadAccountData(user);
      } else {
        setPhoneSessionUser((currentPhoneSession) => {
          if (!currentPhoneSession) {
            setAccount(null);
            setPrivatePii(null);
            setPreviewPersonaState(null);
          }
          return currentPhoneSession;
        });
      }
    });
    return () => {
      unsubscribe();
    };
  }, [loadAccountData]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      setAuthError(msg);
    }
  }, []);

  const sendPhoneLoginOtp = useCallback(async (phoneRaw: string): Promise<PhoneOtpSendResult> => {
    setAuthError(null);
    try {
      const res = await sendServerLoginOtpApi(phoneRaw);
      pendingSessionIdRef.current = res.sessionId;
      pendingPhoneE164Ref.current = res.phoneE164;
      setPhoneOtpPending(true);
      setPhoneOtpMasked(res.maskedPhone);
      return {
        maskedPhone: res.maskedPhone,
        provider: res.provider,
        message: res.message,
      };
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to send Twilio SMS verification code right now.';
      setAuthError(message);
      throw new Error(message);
    }
  }, []);

  const verifyPhoneLoginOtp = useCallback(async (code: string): Promise<void> => {
    setAuthError(null);
    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      const msg = 'Enter the 6-digit verification code sent via SMS to your phone.';
      setAuthError(msg);
      throw new Error(msg);
    }
    if (!pendingPhoneE164Ref.current || !pendingSessionIdRef.current) {
      const msg = 'No active SMS verification session. Request a fresh 6-digit code.';
      setAuthError(msg);
      throw new Error(msg);
    }

    try {
      const verified = await verifyServerLoginOtpApi({
        sessionId: pendingSessionIdRef.current,
        phone: pendingPhoneE164Ref.current,
        code: cleanCode,
      });

      // Store server-signed Bearer token strictly in module memory
      setPhoneSessionToken(verified.sessionToken);

      const sessionUser: PhoneSessionUser = {
        uid: verified.user.uid,
        phoneE164: verified.user.phoneNumber || verified.phoneE164,
        maskedPhone: verified.maskedPhone,
        authMode: verified.user.authMode,
        isAdmin: verified.user.authMode === 'twilio_demo_fixed_otp',
      };
      setPhoneSessionUser(sessionUser);

      // Hydrate an authenticated account record immediately so the user enters the dashboard
      setAccount({
        id: sessionUser.uid,
        uid: sessionUser.uid,
        displayName:
          sessionUser.authMode === 'twilio_demo_fixed_otp'
            ? 'Rajeshwar Singhania (SMS Verified)'
            : verified.user.displayName || `Verified Member (${verified.maskedPhone})`,
        accountType: 'builder',
        organization: 'Apex Infra & Urban Projects',
        verificationStatus: 'Verified',
        createdAt: null,
        updatedAt: null,
      });
      setPrivatePii({
        uid: sessionUser.uid,
        email: '',
        phone: sessionUser.phoneE164,
        phoneVerified: true,
        phoneVerifiedAt: verified.verifiedAt,
        phoneVerificationAttestation: verified.verificationProof,
        updatedAt: null,
      });
      setPreviewPersonaState(null);

      pendingSessionIdRef.current = null;
      pendingPhoneE164Ref.current = null;
      setPhoneOtpPending(false);
      setPhoneOtpMasked(null);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Invalid or expired verification code.';
      setAuthError(message);
      throw new Error(message);
    }
  }, []);

  const logout = useCallback(async () => {
    resetPhoneLoginFlow();
    setPhoneSessionToken(null);
    setPhoneSessionUser(null);
    if (auth.currentUser) {
      await signOut(auth);
    }
    setAccount(null);
    setPrivatePii(null);
    setPreviewPersonaState(null);
  }, [resetPhoneLoginFlow]);

  const refreshAccount = useCallback(async () => {
    if (firebaseUser) {
      await loadAccountData(firebaseUser);
    }
  }, [firebaseUser, loadAccountData]);

  const setDemoPersona = useCallback(
    (persona: DemoPersonaId) => {
      if (canSwitchDemoPersonas) {
        setPreviewPersonaState(persona);
      }
    },
    [canSwitchDemoPersonas],
  );

  const setPreviewRole = useCallback(
    (role: AccountRole) => {
      if (canSwitchDemoPersonas) {
        setPreviewPersonaState(
          role === 'builder' ? 'builder' : role === 'contractor' ? 'contractor' : 'skilled_worker',
        );
      }
    },
    [canSwitchDemoPersonas],
  );

  const resetToRealAccount = useCallback(() => {
    setPreviewPersonaState(null);
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const defaultPersona = defaultPersonaForAccount(
    account?.accountType,
    account?.organization,
    account?.trade,
  );
  const isDemoPersonaOverride = Boolean(
    canSwitchDemoPersonas && previewPersona && previewPersona !== defaultPersona,
  );
  const activeDemoPersona: DemoPersonaId =
    canSwitchDemoPersonas && previewPersona ? previewPersona : defaultPersona;
  const activeDemoPersonaProfile = DEMO_PERSONAS[activeDemoPersona];

  const activeRole: AccountRole =
    canSwitchDemoPersonas && previewPersona
      ? roleForPersona(previewPersona)
      : account?.accountType || 'worker';

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        phoneSessionUser,
        isAuthenticated,
        activeUid,
        isAdmin,
        account,
        privatePii,
        authReady,
        loadingAccount,
        canSwitchDemoPersonas,
        isDemoPersonaOverride,
        activeRole,
        activeDemoPersona,
        activeDemoPersonaProfile,
        setPreviewRole,
        setDemoPersona,
        resetToRealAccount,
        configStatus,
        signInWithGoogle,
        sendPhoneLoginOtp,
        verifyPhoneLoginOtp,
        resetPhoneLoginFlow,
        phoneOtpPending,
        phoneOtpMasked,
        logout,
        refreshAccount,
        authError,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
