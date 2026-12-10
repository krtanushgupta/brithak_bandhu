import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { envConfig } from '../config/env.ts';
import { verifyPhoneSessionToken, type PhoneAuthMode } from '../services/loginOtpService.ts';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  phoneNumber: string;
  name?: string;
  authMode?: 'firebase' | PhoneAuthMode;
}

export function isAdminUser(user: AuthenticatedUser | undefined): boolean {
  if (!user) return false;
  if (user.emailVerified && user.email.toLowerCase() === 'tejalight234@gmail.com') {
    return true;
  }
  if (envConfig.nodeEnv !== 'production' && user.authMode === 'twilio_demo_fixed_otp') {
    return true;
  }
  return false;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      authToken?: string;
      rawBody?: Buffer;
    }
  }
}

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase public certificates (${res.status})`);
  }

  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;

  certCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLength), 'base64');
}

interface JwtHeader {
  alg?: string;
  kid?: string;
}

interface FirebaseTokenPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  email?: string;
  email_verified?: boolean;
  phone_number?: string;
  name?: string;
}

export async function verifyFirebaseIdToken(token: string): Promise<AuthenticatedUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authentication token');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf-8')) as JwtHeader;
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf-8')) as FirebaseTokenPayload;

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm or missing key ID');
  }

  const certs = await getGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Token signing certificate not recognized');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureBuffer = decodeBase64Url(signatureB64);
  const signatureValid = verifier.verify(cert, signatureBuffer);
  if (!signatureValid) {
    throw new Error('Invalid authentication token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Authentication token has expired');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Authentication token issued-at time is invalid');
  }

  const expectedProject = envConfig.firebaseProjectId;
  if (!expectedProject) {
    throw new Error('Firebase project ID is not configured on the server');
  }

  const expectedIssuer = `https://securetoken.google.com/${expectedProject}`;
  if (payload.aud !== expectedProject || payload.iss !== expectedIssuer) {
    throw new Error('Authentication token audience or issuer mismatch');
  }

  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid user subject in authentication token');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: Boolean(payload.email_verified),
    phoneNumber: typeof payload.phone_number === 'string' ? payload.phone_number : '',
    name: typeof payload.name === 'string' ? payload.name : undefined,
  };
}

export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Missing Bearer token.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty.' });
    return;
  }

  // 1. Accept server-signed Twilio SMS OTP session tokens (bbphone.*)
  if (token.startsWith('bbphone.')) {
    const phoneSession = verifyPhoneSessionToken(token);
    if (!phoneSession) {
      res.status(401).json({ error: 'Phone authentication session is invalid or has expired.' });
      return;
    }
    req.user = {
      uid: phoneSession.sub,
      email: '',
      emailVerified: false,
      phoneNumber: phoneSession.phone,
      name: phoneSession.displayName,
      authMode: phoneSession.authMode,
    };
    req.authToken = token;
    next();
    return;
  }

  // 2. Primary production path: cryptographically verified Firebase ID token
  try {
    const user = await verifyFirebaseIdToken(token);
    if (!user.emailVerified && !user.phoneNumber) {
      res.status(403).json({
        error: 'Verified email or verified phone authentication is required.',
      });
      return;
    }
    req.user = { ...user, authMode: 'firebase' };
    req.authToken = token;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid authentication token';
    res.status(401).json({ error: message });
  }
}
