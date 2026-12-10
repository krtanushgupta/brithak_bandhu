import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../services/firebase';
import {
  fetchSystemConfigStatus,
  loginOtpPreflightApi,
  loginOtpVerifyGuardApi,
} from '../services/apiClient';
import { fetchUserAccount, fetchUserPrivatePii } from '../services/firestoreService';
import type { AccountRole, SystemConfigStatus, UserAccount, UserPrivatePii } from '../types';

const ADMIN_EMAIL = 'tejalight234@gmail.com';

function mapFirebasePhoneAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';

  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Enter a valid mobile number with country code (for example, +919876543210).';
    case 'auth/invalid-verification-code':
      return 'Incorrect 6-digit verification code. Check the SMS and try again.';
    case 'auth/code-expired':
    case 'auth/session-expired':
      return 'This login OTP has expired or has already been used. Request a fresh code.';
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded':
      return err instanceof Error && err.message
        ? err.message
        : `Firebase rejected this OTP request (${code}).`;
    case 'auth/operation-not-allowed':
      return 'Phone OTP Sign-In is not yet enabled in the Firebase Console (Authentication → Sign-in method → Phone).';
    case 'auth/billing-not-enabled':
      return 'Firebase SMS delivery requires Firebase Billing (Blaze plan) or Firebase Console Test Phone Numbers.';
    case 'auth/unauthorized-domain':
      return 'This app domain is not allowlisted in Firebase Console (Authentication → Settings → Authorized domains).';
    case 'auth/captcha-check-failed':
      return 'Security verification check failed. Refresh the modal and try again.';
    default:
      if (err instanceof Error && err.message) {
        return err.message;
      }
      return 'Unable to complete Phone OTP verification right now.';
  }
}

interface PhoneOtpSendResult {
  maskedPhone: string;
}

interface AuthContextValue {
  firebaseUser: User | null;
  account: UserAccount | null;
  privatePii: UserPrivatePii | null;
  authReady: boolean;
  loadingAccount: boolean;
  isAdminUser: boolean;
  activeRole: AccountRole;
  setPreviewRole: (role: AccountRole) => void;
  configStatus: SystemConfigStatus | null;
  signInWithGoogle: () => Promise<void>;
  sendPhoneLoginOtp: (phoneRaw: string, recaptchaContainerId: string) => Promise<PhoneOtpSendResult>;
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
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [privatePii, setPrivatePii] = useState<UserPrivatePii | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingAccount, setLoadingAccount] = useState(false);
  const [previewRole, setPreviewRoleState] = useState<AccountRole | null>(null);
  const [configStatus, setConfigStatus] = useState<SystemConfigStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Ephemeral in-memory Phone OTP session state (never stored in localStorage)
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const confirmationRef = useRef<ConfirmationResult | null>(null);
  const confirmationUsedRef = useRef<boolean>(false);
  const pendingPhoneE164Ref = useRef<string | null>(null);
  const [phoneOtpPending, setPhoneOtpPending] = useState(false);
  const [phoneOtpMasked, setPhoneOtpMasked] = useState<string | null>(null);

  const isAdminUser = Boolean(
    firebaseUser?.emailVerified && firebaseUser.email?.toLowerCase() === ADMIN_EMAIL,
  );

  const clearRecaptcha = useCallback(() => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // Ignore cleanup errors if DOM node already unmounted
      }
      recaptchaRef.current = null;
    }
  }, []);

  const resetPhoneLoginFlow = useCallback(() => {
    clearRecaptcha();
    confirmationRef.current = null;
    confirmationUsedRef.current = false;
    pendingPhoneE164Ref.current = null;
    setPhoneOtpPending(false);
    setPhoneOtpMasked(null);
    setAuthError(null);
  }, [clearRecaptcha]);

  const loadAccountData = useCallback(async (user: User) => {
    setLoadingAccount(true);
    try {
      const [acct, pii] = await Promise.all([
        fetchUserAccount(user.uid),
        fetchUserPrivatePii(user.uid),
      ]);
      setAccount(acct);
      setPrivatePii(pii);
      setPreviewRoleState(null);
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
        await loadAccountData(user);
      } else {
        setAccount(null);
        setPrivatePii(null);
        setPreviewRoleState(null);
      }
    });
    return () => {
      unsubscribe();
      clearRecaptcha();
    };
  }, [loadAccountData, clearRecaptcha]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      setAuthError(msg);
    }
  }, []);

  const sendPhoneLoginOtp = useCallback(
    async (phoneRaw: string, recaptchaContainerId: string): Promise<PhoneOtpSendResult> => {
      setAuthError(null);
      try {
        // 1. Server-side phone validation & E.164 normalization (no application-level resend delay)
        const preflight = await loginOtpPreflightApi(phoneRaw);

        // 2. Cleanly initialize a fresh invisible RecaptchaVerifier for immediate send/resend
        clearRecaptcha();
        const container = document.getElementById(recaptchaContainerId);
        if (!container) {
          throw new Error('Verification container is not ready. Please reopen Phone Sign-In.');
        }
        container.innerHTML = '';

        const verifier = new RecaptchaVerifier(auth, container, {
          size: 'invisible',
          'expired-callback': () => {
            clearRecaptcha();
          },
        });
        recaptchaRef.current = verifier;

        // 3. Dispatch real Firebase Phone Auth OTP (generated & verified strictly on Firebase servers)
        const confirmation = await signInWithPhoneNumber(auth, preflight.phoneE164, verifier);
        confirmationRef.current = confirmation;
        confirmationUsedRef.current = false;
        pendingPhoneE164Ref.current = preflight.phoneE164;
        setPhoneOtpPending(true);
        setPhoneOtpMasked(preflight.maskedPhone);

        return {
          maskedPhone: preflight.maskedPhone,
        };
      } catch (err) {
        clearRecaptcha();
        const message = mapFirebasePhoneAuthError(err);
        setAuthError(message);
        throw new Error(message);
      }
    },
    [clearRecaptcha],
  );

  const verifyPhoneLoginOtp = useCallback(
    async (code: string): Promise<void> => {
      setAuthError(null);
      const cleanCode = code.trim();
      if (!/^\d{6}$/.test(cleanCode)) {
        const msg = 'Enter the 6-digit verification code sent to your phone.';
        setAuthError(msg);
        throw new Error(msg);
      }
      if (!confirmationRef.current || !pendingPhoneE164Ref.current) {
        const msg = 'No active login OTP session. Request a new 6-digit code.';
        setAuthError(msg);
        throw new Error(msg);
      }
      if (confirmationUsedRef.current) {
        const msg = 'This login OTP has already been used. Request a fresh code.';
        setAuthError(msg);
        throw new Error(msg);
      }

      try {
        // 1. Enforce server-side verification attempt rate limits before confirming
        await loginOtpVerifyGuardApi(pendingPhoneE164Ref.current);

        // 2. Verify OTP on Firebase Auth servers; session is ONLY established if confirm() succeeds
        await confirmationRef.current.confirm(cleanCode);

        // 3. Mark challenge consumed immediately to block reuse
        confirmationUsedRef.current = true;
        confirmationRef.current = null;
        pendingPhoneE164Ref.current = null;
        setPhoneOtpPending(false);
        setPhoneOtpMasked(null);
        clearRecaptcha();
      } catch (err) {
        const message = mapFirebasePhoneAuthError(err);
        setAuthError(message);
        throw new Error(message);
      }
    },
    [clearRecaptcha],
  );

  const logout = useCallback(async () => {
    resetPhoneLoginFlow();
    await signOut(auth);
    setAccount(null);
    setPrivatePii(null);
    setPreviewRoleState(null);
  }, [resetPhoneLoginFlow]);

  const refreshAccount = useCallback(async () => {
    if (firebaseUser) {
      await loadAccountData(firebaseUser);
    }
  }, [firebaseUser, loadAccountData]);

  const setPreviewRole = useCallback(
    (role: AccountRole) => {
      if (isAdminUser) {
        setPreviewRoleState(role);
      }
    },
    [isAdminUser],
  );

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const activeRole: AccountRole =
    isAdminUser && previewRole ? previewRole : account?.accountType || 'worker';

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        account,
        privatePii,
        authReady,
        loadingAccount,
        isAdminUser,
        activeRole,
        setPreviewRole,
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
