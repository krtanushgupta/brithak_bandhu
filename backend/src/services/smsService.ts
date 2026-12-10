import { envConfig } from '../config/env.ts';

export interface OtpDeliveryPayload {
  toPhoneE164: string;
  purpose: 'login' | 'attendance';
  code: string;
  expiresMinutes: number;
  contextLabel?: string;
}

export interface OtpDeliveryResult {
  delivered: boolean;
  channel: 'twilio_sms' | 'custom_adapter' | 'unconfigured';
  providerMessageId?: string;
  error?: string;
}

export type OtpDeliveryAdapter = (payload: OtpDeliveryPayload) => Promise<OtpDeliveryResult>;

export function isSmsProviderConfigured(): boolean {
  return Boolean(
    envConfig.twilioAccountSid && envConfig.twilioAuthToken && envConfig.twilioFromNumber,
  );
}

/**
 * Masks a phone number for safe operational diagnostics (never returns full PII).
 */
export function maskPhoneNumber(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Normalizes and validates an E.164 phone number (defaults 10-digit Indian mobiles to +91).
 */
export function normalizePhoneE164(raw: string): string | null {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  if (/^91[6-9]\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  return null;
}

/**
 * Sends an OTP strictly out-of-band via Twilio SMS REST API when credentials are configured.
 * Never logs the OTP code, auth tokens, or unmasked phone numbers.
 */
export async function sendOtpViaSms(payload: OtpDeliveryPayload): Promise<OtpDeliveryResult> {
  if (!isSmsProviderConfigured()) {
    return {
      delivered: false,
      channel: 'unconfigured',
      error:
        'Server-side SMS delivery provider is not configured. Configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER.',
    };
  }

  const bodyText =
    payload.purpose === 'login'
      ? `Your Bhritak Bandhu sign-in OTP is ${payload.code}. It expires in ${payload.expiresMinutes} minutes. Do not share this code with anyone.`
      : `Your Bhritak Bandhu site attendance confirmation OTP${payload.contextLabel ? ` for ${payload.contextLabel}` : ''} is ${payload.code}. Valid for ${payload.expiresMinutes} minutes. Only confirm if you worked this shift.`;

  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(envConfig.twilioAccountSid)}/Messages.json`;
  const authHeader = Buffer.from(
    `${envConfig.twilioAccountSid}:${envConfig.twilioAuthToken}`,
  ).toString('base64');

  const formParams = new URLSearchParams({
    To: payload.toPhoneE164,
    From: envConfig.twilioFromNumber,
    Body: bodyText,
  });

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formParams.toString(),
    });

    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string; code?: number };
      const providerMsg =
        typeof errData.message === 'string' && errData.message.trim()
          ? errData.message.trim()
          : `SMS gateway rejected delivery (HTTP ${res.status}).`;
      return {
        delivered: false,
        channel: 'twilio_sms',
        error: providerMsg,
      };
    }

    const data = (await res.json().catch(() => ({}))) as { sid?: string };
    return {
      delivered: true,
      channel: 'twilio_sms',
      providerMessageId: typeof data.sid === 'string' ? data.sid : undefined,
    };
  } catch {
    return {
      delivered: false,
      channel: 'twilio_sms',
      error: 'Unable to reach SMS delivery provider. Please try again shortly.',
    };
  }
}
