import { envConfig } from '../config/env.ts';

export interface AuthoritativeAttendanceDoc {
  id: string;
  projectId: string;
  projectName: string;
  assignmentId: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  workerName: string;
  dateKey: string;
  shiftType: 'Full Day' | 'Half Day' | 'Overtime';
  wageEarnedInr: number;
  status: string;
  workerAcknowledged: boolean;
  otpVerified: boolean;
  locked: boolean;
}

export interface AuthoritativeUserContactDoc {
  uid: string;
  phone: string;
}

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function readStr(fields: Record<string, FirestoreRestValue>, key: string): string {
  const val = fields[key]?.stringValue;
  return typeof val === 'string' ? val : '';
}

function readBool(fields: Record<string, FirestoreRestValue>, key: string): boolean {
  return Boolean(fields[key]?.booleanValue);
}

function readNum(fields: Record<string, FirestoreRestValue>, key: string): number {
  const v = fields[key];
  if (!v) return 0;
  if (typeof v.doubleValue === 'number') return v.doubleValue;
  if (typeof v.integerValue === 'string') return Number(v.integerValue) || 0;
  return 0;
}

function buildDocumentUrl(docPath: string): string | null {
  if (!envConfig.firebaseProjectId || !envConfig.firestoreDatabaseId) {
    return null;
  }
  const encodedPath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(envConfig.firebaseProjectId)}/databases/${encodeURIComponent(envConfig.firestoreDatabaseId)}/documents/${encodedPath}`;
}

/**
 * Fetches an authoritative attendance document directly from Firestore using the caller's
 * verified Firebase ID token (enforced by Firestore Security Rules, zero Admin IAM needed).
 */
export async function fetchAuthoritativeAttendanceDoc(
  attendanceId: string,
  callerBearerToken: string,
): Promise<{
  ok: boolean;
  notFound?: boolean;
  forbidden?: boolean;
  doc?: AuthoritativeAttendanceDoc;
  error?: string;
}> {
  const url = buildDocumentUrl(`attendance/${attendanceId}`);
  if (!url) {
    return { ok: false, error: 'Firestore project configuration is unavailable on the server.' };
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${callerBearerToken}`,
      },
    });

    if (res.status === 404) {
      return { ok: false, notFound: true, error: 'Attendance record was not found.' };
    }
    if (res.status === 403 || res.status === 401) {
      return {
        ok: false,
        forbidden: true,
        error: 'You are not authorized to access this attendance record.',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        error: `Unable to verify attendance record with Firestore (HTTP ${res.status}).`,
      };
    }

    const body = (await res.json()) as FirestoreRestDoc;
    const fields = body.fields || {};
    const shiftRaw = readStr(fields, 'shiftType');
    const shiftType: 'Full Day' | 'Half Day' | 'Overtime' =
      shiftRaw === 'Half Day' || shiftRaw === 'Overtime' ? shiftRaw : 'Full Day';

    return {
      ok: true,
      doc: {
        id: attendanceId,
        projectId: readStr(fields, 'projectId'),
        projectName: readStr(fields, 'projectName'),
        assignmentId: readStr(fields, 'assignmentId'),
        builderId: readStr(fields, 'builderId'),
        contractorId: readStr(fields, 'contractorId'),
        workerId: readStr(fields, 'workerId'),
        workerName: readStr(fields, 'workerName'),
        dateKey: readStr(fields, 'dateKey'),
        shiftType,
        wageEarnedInr: readNum(fields, 'wageEarnedInr'),
        status: readStr(fields, 'status'),
        workerAcknowledged: readBool(fields, 'workerAcknowledged'),
        otpVerified: readBool(fields, 'otpVerified'),
        locked: readBool(fields, 'locked'),
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach Firestore to validate attendance ownership.',
    };
  }
}

/**
 * Fetches the authenticated user's own private contact phone number from Firestore.
 */
export async function fetchCallerPrivateContactPhone(
  uid: string,
  callerBearerToken: string,
): Promise<string | null> {
  const url = buildDocumentUrl(`users/${uid}/private/contact`);
  if (!url) return null;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${callerBearerToken}`,
      },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as FirestoreRestDoc;
    const phone = readStr(body.fields || {}, 'phone').trim();
    return phone || null;
  } catch {
    return null;
  }
}


export interface AuthenticatedAgnesProfile {
  uid: string;
  displayName: string;
  role: 'builder' | 'contractor' | 'worker';
}

/**
 * Resolve Agnes identity from the caller's own Firestore user document.
 * The browser must not be allowed to choose its own role or display name.
 */
export async function fetchAuthenticatedAgnesProfile(
  uid: string,
  callerBearerToken: string,
): Promise<{ ok: true; profile: AuthenticatedAgnesProfile } | { ok: false; error: string }> {
  const url = buildDocumentUrl(`users/${uid}`);
  if (!url) return { ok: false, error: 'Firestore project configuration is unavailable.' };

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${callerBearerToken}` },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'You are not authorized to read your account profile.' };
    }
    if (res.status === 404) {
      return { ok: false, error: 'Your account profile was not found.' };
    }
    if (!res.ok) {
      return { ok: false, error: `Unable to resolve account profile (HTTP ${res.status}).` };
    }

    const body = (await res.json()) as FirestoreRestDoc;
    const fields = body.fields || {};
    const role = readStr(fields, 'accountType');
    if (role !== 'builder' && role !== 'contractor' && role !== 'worker') {
      return { ok: false, error: 'Your account has no valid Agnes role.' };
    }

    return {
      ok: true,
      profile: {
        uid,
        displayName: readStr(fields, 'displayName') || 'User',
        role,
      },
    };
  } catch {
    return { ok: false, error: 'Unable to reach Firestore to resolve your account profile.' };
  }
}
