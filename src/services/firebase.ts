import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import bundledFirebaseConfig from '../../firebase-applet-config.json';

function cleanClientEnv(value: string | undefined): string {
  const trimmed = (value || '').trim();
  if (!trimmed || /^(MY_|YOUR_|REPLACE_|<.+>|remixed-project-id)/i.test(trimmed)) {
    return '';
  }
  return trimmed;
}

const hasProvisionedBundledConfig = Boolean(
  cleanClientEnv(bundledFirebaseConfig.projectId) &&
    cleanClientEnv(bundledFirebaseConfig.apiKey) &&
    cleanClientEnv(bundledFirebaseConfig.appId),
);

const resolvedFirebaseConfig = hasProvisionedBundledConfig
  ? {
      apiKey: cleanClientEnv(bundledFirebaseConfig.apiKey),
      authDomain: cleanClientEnv(bundledFirebaseConfig.authDomain),
      projectId: cleanClientEnv(bundledFirebaseConfig.projectId),
      appId: cleanClientEnv(bundledFirebaseConfig.appId),
      storageBucket: cleanClientEnv(bundledFirebaseConfig.storageBucket),
      messagingSenderId: cleanClientEnv(bundledFirebaseConfig.messagingSenderId),
    }
  : {
      apiKey: cleanClientEnv(import.meta.env.VITE_FIREBASE_API_KEY) || '',
      authDomain: cleanClientEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) || '',
      projectId: cleanClientEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID) || '',
      appId: cleanClientEnv(import.meta.env.VITE_FIREBASE_APP_ID) || '',
      storageBucket: cleanClientEnv(bundledFirebaseConfig.storageBucket) || '',
      messagingSenderId: cleanClientEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) || '',
    };

const resolvedFirestoreDatabaseId = hasProvisionedBundledConfig
  ? cleanClientEnv(bundledFirebaseConfig.firestoreDatabaseId) || '(default)'
  : cleanClientEnv(import.meta.env.VITE_FIREBASE_DATABASE_ID) || '(default)';

const missingClientFirebaseVars: string[] = [];
if (!resolvedFirebaseConfig.apiKey) missingClientFirebaseVars.push('VITE_FIREBASE_API_KEY');
if (!resolvedFirebaseConfig.authDomain) missingClientFirebaseVars.push('VITE_FIREBASE_AUTH_DOMAIN');
if (!resolvedFirebaseConfig.projectId) missingClientFirebaseVars.push('VITE_FIREBASE_PROJECT_ID');
if (!resolvedFirebaseConfig.appId) missingClientFirebaseVars.push('VITE_FIREBASE_APP_ID');
if (!resolvedFirebaseConfig.messagingSenderId) {
  missingClientFirebaseVars.push('VITE_FIREBASE_MESSAGING_SENDER_ID');
}

if (missingClientFirebaseVars.length > 0) {
  console.warn(
    `[Bhritak Bandhu] Missing Firebase web configuration variables: ${missingClientFirebaseVars.join(', ')}`,
  );
}

const app = initializeApp(resolvedFirebaseConfig);
export const db =
  resolvedFirestoreDatabaseId && resolvedFirestoreDatabaseId !== '(default)'
    ? getFirestore(app, resolvedFirestoreDatabaseId)
    : getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
