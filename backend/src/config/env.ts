import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export interface BundledFirebaseConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

export function cleanEnvValue(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || /^(MY_|YOUR_|REPLACE_|<.+>)/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

export function loadBundledFirebaseConfig(): BundledFirebaseConfig {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as BundledFirebaseConfig;
    }
  } catch {
    // Fallback cleanly to environment variables if bundled config is unavailable
  }
  return {};
}

function resolveFirebaseServerConfig(): { projectId: string; firestoreDatabaseId: string } {
  const bundled = loadBundledFirebaseConfig();
  return {
    projectId:
      cleanEnvValue(process.env.FIREBASE_PROJECT_ID) ||
      cleanEnvValue(process.env.VITE_FIREBASE_PROJECT_ID) ||
      cleanEnvValue(bundled.projectId),
    firestoreDatabaseId:
      cleanEnvValue(process.env.FIRESTORE_DATABASE_ID) ||
      cleanEnvValue(process.env.VITE_FIREBASE_DATABASE_ID) ||
      cleanEnvValue(bundled.firestoreDatabaseId) ||
      '(default)',
  };
}

const fbConfig = resolveFirebaseServerConfig();

export const envConfig = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: cleanEnvValue(process.env.NODE_ENV) || 'development',
  appUrl: cleanEnvValue(process.env.APP_URL) || 'http://localhost:3000',
  firebaseProjectId: fbConfig.projectId,
  firestoreDatabaseId: fbConfig.firestoreDatabaseId,
  geminiApiKey: cleanEnvValue(process.env.GEMINI_API_KEY),
  razorpayKeyId: cleanEnvValue(process.env.RAZORPAY_KEY_ID),
  razorpayKeySecret: cleanEnvValue(process.env.RAZORPAY_KEY_SECRET),
  razorpayWebhookSecret: cleanEnvValue(process.env.RAZORPAY_WEBHOOK_SECRET),
  razorpayRouteEnabled: cleanEnvValue(process.env.RAZORPAY_ROUTE_ENABLED).toLowerCase() === 'true',
  twilioAccountSid: cleanEnvValue(process.env.TWILIO_ACCOUNT_SID),
  twilioAuthToken: cleanEnvValue(process.env.TWILIO_AUTH_TOKEN),
  twilioFromNumber: cleanEnvValue(process.env.TWILIO_FROM_NUMBER),
  twilioVerifyServiceSid: cleanEnvValue(process.env.TWILIO_VERIFY_SERVICE_SID),
  allowDevMockVerification:
    (cleanEnvValue(process.env.NODE_ENV) || 'development') !== 'production' &&
    cleanEnvValue(process.env.ALLOW_DEV_MOCK_VERIFICATION).toLowerCase() === 'true',
};

export interface StartupConfigReport {
  firebaseWeb: {
    configured: boolean;
    source: 'env' | 'firebase-applet-config.json' | 'mixed' | 'missing';
    missingVars: string[];
  };
  twilioVerify: {
    configured: boolean;
    missingVars: string[];
  };
  twilioSms: {
    configured: boolean;
    missingVars: string[];
  };
  gemini: {
    configured: boolean;
    missingVars: string[];
  };
  razorpay: {
    routeEnabled: boolean;
    optional: boolean;
    configured: boolean;
    missingVars: string[];
    requiredMissingVars: string[];
  };
}

/**
 * Pure startup configuration inspection.
 * Reports ONLY missing environment variable names and boolean readiness flags — NEVER values.
 * Razorpay remains optional while RAZORPAY_ROUTE_ENABLED is false and never blocks Firebase or OTP startup.
 */
export function validateStartupConfig(
  envSource: Record<string, string | undefined> = process.env,
  bundled: BundledFirebaseConfig = loadBundledFirebaseConfig(),
): StartupConfigReport {
  const firebaseFields: Array<{ envVar: string; bundledKey: keyof BundledFirebaseConfig }> = [
    { envVar: 'VITE_FIREBASE_API_KEY', bundledKey: 'apiKey' },
    { envVar: 'VITE_FIREBASE_AUTH_DOMAIN', bundledKey: 'authDomain' },
    { envVar: 'VITE_FIREBASE_PROJECT_ID', bundledKey: 'projectId' },
    { envVar: 'VITE_FIREBASE_APP_ID', bundledKey: 'appId' },
    { envVar: 'VITE_FIREBASE_MESSAGING_SENDER_ID', bundledKey: 'messagingSenderId' },
  ];

  let envCount = 0;
  let bundledCount = 0;
  const firebaseMissing: string[] = [];

  for (const field of firebaseFields) {
    const fromEnv =
      cleanEnvValue(envSource[field.envVar]) ||
      (field.envVar === 'VITE_FIREBASE_PROJECT_ID'
        ? cleanEnvValue(envSource.FIREBASE_PROJECT_ID)
        : '');
    const fromBundled = cleanEnvValue(bundled[field.bundledKey]);

    if (fromEnv) {
      envCount += 1;
    } else if (fromBundled) {
      bundledCount += 1;
    } else {
      firebaseMissing.push(field.envVar);
    }
  }

  const firebaseSource: StartupConfigReport['firebaseWeb']['source'] =
    firebaseMissing.length > 0
      ? 'missing'
      : envCount === firebaseFields.length
        ? 'env'
        : bundledCount === firebaseFields.length
          ? 'firebase-applet-config.json'
          : 'mixed';

  const twilioVerifyMissing: string[] = [];
  if (!cleanEnvValue(envSource.TWILIO_ACCOUNT_SID)) twilioVerifyMissing.push('TWILIO_ACCOUNT_SID');
  if (!cleanEnvValue(envSource.TWILIO_AUTH_TOKEN)) twilioVerifyMissing.push('TWILIO_AUTH_TOKEN');
  if (!cleanEnvValue(envSource.TWILIO_VERIFY_SERVICE_SID)) {
    twilioVerifyMissing.push('TWILIO_VERIFY_SERVICE_SID');
  }

  const twilioSmsMissing: string[] = [];
  if (!cleanEnvValue(envSource.TWILIO_ACCOUNT_SID)) twilioSmsMissing.push('TWILIO_ACCOUNT_SID');
  if (!cleanEnvValue(envSource.TWILIO_AUTH_TOKEN)) twilioSmsMissing.push('TWILIO_AUTH_TOKEN');
  if (!cleanEnvValue(envSource.TWILIO_FROM_NUMBER)) twilioSmsMissing.push('TWILIO_FROM_NUMBER');

  const geminiMissing: string[] = [];
  if (!cleanEnvValue(envSource.GEMINI_API_KEY)) geminiMissing.push('GEMINI_API_KEY');

  const razorpayRouteEnabled =
    cleanEnvValue(envSource.RAZORPAY_ROUTE_ENABLED).toLowerCase() === 'true';
  const razorpayMissing: string[] = [];
  if (!cleanEnvValue(envSource.RAZORPAY_KEY_ID)) razorpayMissing.push('RAZORPAY_KEY_ID');
  if (!cleanEnvValue(envSource.RAZORPAY_KEY_SECRET)) razorpayMissing.push('RAZORPAY_KEY_SECRET');
  if (!cleanEnvValue(envSource.RAZORPAY_WEBHOOK_SECRET)) {
    razorpayMissing.push('RAZORPAY_WEBHOOK_SECRET');
  }

  const razorpayConfigured = razorpayRouteEnabled
    ? razorpayMissing.length === 0
    : Boolean(
        cleanEnvValue(envSource.RAZORPAY_KEY_ID) && cleanEnvValue(envSource.RAZORPAY_KEY_SECRET),
      );

  return {
    firebaseWeb: {
      configured: firebaseMissing.length === 0,
      source: firebaseSource,
      missingVars: firebaseMissing,
    },
    twilioVerify: {
      configured: twilioVerifyMissing.length === 0,
      missingVars: twilioVerifyMissing,
    },
    twilioSms: {
      configured: twilioSmsMissing.length === 0,
      missingVars: twilioSmsMissing,
    },
    gemini: {
      configured: geminiMissing.length === 0,
      missingVars: geminiMissing,
    },
    razorpay: {
      routeEnabled: razorpayRouteEnabled,
      optional: !razorpayRouteEnabled,
      configured: razorpayConfigured,
      missingVars: razorpayMissing,
      requiredMissingVars: razorpayRouteEnabled ? [...razorpayMissing] : [],
    },
  };
}

export function formatStartupConfigLines(report: StartupConfigReport): string[] {
  const lines: string[] = ['[Startup Config Check] Bhritak Bandhu service readiness (names only, never values):'];

  lines.push(
    report.firebaseWeb.configured
      ? `  - Firebase Auth & Firestore: READY (source: ${report.firebaseWeb.source})`
      : `  - Firebase Auth & Firestore: MISSING [${report.firebaseWeb.missingVars.join(', ')}]`,
  );

  lines.push(
    report.twilioVerify.configured
      ? '  - Twilio Verify (Phone Login & Registration OTP): READY'
      : `  - Twilio Verify (Phone Login & Registration OTP): MISSING [${report.twilioVerify.missingVars.join(', ')}]`,
  );

  lines.push(
    report.twilioSms.configured
      ? '  - Twilio Programmable SMS (Attendance OTP): READY'
      : `  - Twilio Programmable SMS (Attendance OTP): MISSING [${report.twilioSms.missingVars.join(', ')}]`,
  );

  lines.push(
    report.gemini.configured
      ? '  - Agnes AI (Gemini API): READY'
      : `  - Agnes AI (Gemini API): MISSING [${report.gemini.missingVars.join(', ')}]`,
  );

  if (report.razorpay.routeEnabled) {
    lines.push(
      report.razorpay.requiredMissingVars.length === 0
        ? '  - Razorpay Route (RAZORPAY_ROUTE_ENABLED=true): READY'
        : `  - Razorpay Route (RAZORPAY_ROUTE_ENABLED=true): MISSING REQUIRED [${report.razorpay.requiredMissingVars.join(', ')}]`,
    );
  } else {
    lines.push(
      report.razorpay.configured
        ? '  - Razorpay Payments (optional, RAZORPAY_ROUTE_ENABLED=false): READY'
        : `  - Razorpay Payments (optional, RAZORPAY_ROUTE_ENABLED=false): NOT CONFIGURED (optional vars: ${report.razorpay.missingVars.join(', ')})`,
    );
  }

  return lines;
}

export function logStartupConfigCheck(
  logger: Pick<Console, 'info' | 'warn'> = console,
): StartupConfigReport {
  const report = validateStartupConfig();
  const lines = formatStartupConfigLines(report);
  const hasImportantWarnings =
    !report.firebaseWeb.configured ||
    !report.twilioVerify.configured ||
    !report.twilioSms.configured ||
    report.razorpay.requiredMissingVars.length > 0;

  if (hasImportantWarnings) {
    logger.warn(lines.join('\n'));
  } else {
    logger.info(lines.join('\n'));
  }

  return report;
}

export function getPublicConfigStatus() {
  const razorpayConfigured = Boolean(envConfig.razorpayKeyId && envConfig.razorpayKeySecret);
  const webhookConfigured = Boolean(envConfig.razorpayWebhookSecret);
  const geminiConfigured = Boolean(envConfig.geminiApiKey);
  const smsProviderConfigured = Boolean(
    envConfig.twilioAccountSid && envConfig.twilioAuthToken && envConfig.twilioFromNumber,
  );
  const twilioVerifyConfigured = Boolean(
    envConfig.twilioAccountSid && envConfig.twilioAuthToken && envConfig.twilioVerifyServiceSid,
  );

  return {
    geminiConfigured,
    razorpayConfigured,
    razorpayKeyId: razorpayConfigured ? envConfig.razorpayKeyId : null,
    razorpayMode: razorpayConfigured
      ? envConfig.razorpayKeyId.startsWith('rzp_live_')
        ? 'live'
        : 'test'
      : 'unconfigured',
    webhookConfigured,
    razorpayRouteEnabled:
      razorpayConfigured && webhookConfigured && envConfig.razorpayRouteEnabled,
    smsProviderConfigured,
    twilioVerifyConfigured,
    devMockVerificationEnabled: envConfig.allowDevMockVerification,
    environment: envConfig.nodeEnv,
  };
}

