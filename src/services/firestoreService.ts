import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AccountRole,
  AgnesAuditLogRecord,
  AgnesCaseRecord,
  AgnesConversationMessageRecord,
  AgnesConversationRecord,
  AttendanceRecord,
  ContractorProfile,
  DemoPersonaId,
  DisputeRecord,
  FeedbackCategory,
  FeedbackEntryRecord,
  MessageRecord,
  NotificationRecord,
  PaymentEvent,
  PaymentRecord,
  PaymentStatus,
  ProjectRecord,
  SiteAssignment,
  UserAccount,
  UserPrivatePii,
  VerificationRecord,
  VerificationStatus,
  WorkerCategory,
  WorkerProfile,
  WorkProof,
  WorkRecord,
} from '../types';

function sanitizeSkills(skills?: string[]): string[] {
  if (!Array.isArray(skills)) return [];
  return skills
    .map((s) => String(s || '').trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 15);
}

function clamp(str: string, max: number): string {
  return str.trim().slice(0, max);
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined));
}

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function fetchUserAccount(uid: string): Promise<UserAccount | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<UserAccount, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchUserPrivatePii(uid: string): Promise<UserPrivatePii | null> {
  const path = `users/${uid}/private/contact`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'contact'));
    if (!snap.exists()) return null;
    return snap.data() as UserPrivatePii;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function registerUserAccount(params: {
  uid: string;
  displayName: string;
  email: string;
  accountType: AccountRole;
  organization: string;
  trade: string;
  workerCategory?: WorkerCategory;
  skills?: string[];
  experienceYears?: number;
  workProfileSummary?: string;
  phone: string;
  phoneVerified?: boolean;
  phoneVerifiedAt?: string;
  phoneVerificationAttestation?: string;
  city: string;
  dailyWageInr: number;
}): Promise<UserAccount> {
  const safeName = clamp(params.displayName || 'User', 100);
  const safeOrg = clamp(params.organization || 'Independent', 120);
  const safeTrade = clamp(params.trade || 'General Construction', 80);

  const batch = writeBatch(db);
  const ts = serverTimestamp();

  batch.set(doc(db, 'users', params.uid), {
    uid: params.uid,
    displayName: safeName,
    accountType: params.accountType,
    organization: safeOrg,
    trade: safeTrade,
    verificationStatus: 'Pending',
    createdAt: ts,
    updatedAt: ts,
  });

  const hasValidAttestation =
    Boolean(params.phoneVerified) &&
    typeof params.phoneVerificationAttestation === 'string' &&
    /^bbpv_[a-f0-9]{48}$/.test(params.phoneVerificationAttestation);

  batch.set(doc(db, 'users', params.uid, 'private', 'contact'), {
    uid: params.uid,
    email: clamp(params.email, 160),
    phone: clamp(params.phone, 24),
    phoneVerified: hasValidAttestation,
    phoneVerifiedAt: hasValidAttestation ? clamp(params.phoneVerifiedAt || '', 40) : '',
    phoneVerificationAttestation: hasValidAttestation
      ? clamp(params.phoneVerificationAttestation || '', 64)
      : '',
    address: clamp(params.city, 240),
    razorpayLinkedAccountId: '',
    updatedAt: ts,
  });

  if (params.accountType === 'builder') {
    batch.set(doc(db, 'builders', params.uid), {
      userId: params.uid,
      displayName: safeName,
      companyName: safeOrg,
      city: clamp(params.city || 'Bengaluru', 80),
      createdAt: ts,
      updatedAt: ts,
    });
  } else if (params.accountType === 'contractor') {
    batch.set(doc(db, 'contractors', params.uid), {
      userId: params.uid,
      createdByUid: params.uid,
      builderId: '',
      displayName: safeName,
      firmName: safeOrg,
      specialization: safeTrade,
      isOpenForAssignment: true,
      createdAt: ts,
      updatedAt: ts,
    });
  } else {
    const wage = Math.min(50000, Math.max(100, Math.round(params.dailyWageInr || 750)));
    const category: WorkerCategory =
      params.workerCategory ||
      (safeTrade.toLowerCase().includes('dihadi') ? 'profileless_dihadi' : 'skilled');
    const cleanSkills = category === 'skilled' ? sanitizeSkills(params.skills) : [];
    const expYears =
      category === 'skilled' && typeof params.experienceYears === 'number'
        ? Math.max(0, Math.min(60, Math.round(params.experienceYears)))
        : 0;
    batch.set(doc(db, 'workers', params.uid), {
      userId: params.uid,
      createdByUid: params.uid,
      contractorId: '',
      builderId: '',
      displayName: safeName,
      trade: safeTrade,
      workerCategory: category,
      skills: cleanSkills,
      experienceYears: expYears,
      workProfileSummary:
        category === 'skilled' ? clamp(params.workProfileSummary || '', 300) : '',
      dailyWageInr: wage,
      verificationStatus: 'Pending',
      isOpenForAssignment: true,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  try {
    await batch.commit();
    const created = await fetchUserAccount(params.uid);
    if (!created) throw new Error('Account creation did not persist.');
    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function updatePrivateLinkedAccount(uid: string, email: string, linkedAccountId: string) {
  const path = `users/${uid}/private/contact`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'private', 'contact'),
      {
        uid,
        email: clamp(email, 160),
        razorpayLinkedAccountId: clamp(linkedAccountId, 64),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Projects ---
export async function listProjectsForRole(uid: string, role: AccountRole): Promise<ProjectRecord[]> {
  const path = 'projects';
  try {
    const q =
      role === 'builder'
        ? query(collection(db, path), where('builderId', '==', uid), limit(50))
        : role === 'contractor'
          ? query(collection(db, path), where('contractorIds', 'array-contains', uid), limit(50))
          : query(collection(db, path), where('workerIds', 'array-contains', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createProject(params: {
  builderId: string;
  builderName: string;
  name: string;
  siteLocation: string;
  siteCode: string;
  budgetInr: number;
  contractorIds?: string[];
}): Promise<string> {
  const id = makeDocId('proj');
  try {
    await setDoc(doc(db, 'projects', id), {
      builderId: params.builderId,
      builderName: clamp(params.builderName, 100),
      name: clamp(params.name, 140),
      siteLocation: clamp(params.siteLocation, 200),
      siteCode: clamp(params.siteCode.toUpperCase(), 40),
      budgetInr: Math.max(0, Math.min(10_000_000_000, Math.round(params.budgetInr))),
      progressPercent: 0,
      status: 'Active',
      contractorIds: (params.contractorIds || []).slice(0, 25),
      workerIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `projects/${id}`);
  }
}

export async function updateProjectMeta(
  projectId: string,
  updates: Partial<Pick<ProjectRecord, 'progressPercent' | 'status' | 'contractorIds' | 'workerIds'>>,
) {
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      ...stripUndefined(updates),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `projects/${projectId}`);
  }
}

// --- Contractors & Workers ---
export async function listContractorsForBuilder(builderId: string): Promise<ContractorProfile[]> {
  try {
    const [assignedSnap, openSnap] = await Promise.all([
      getDocs(query(collection(db, 'contractors'), where('builderId', '==', builderId), limit(50))),
      getDocs(
        query(collection(db, 'contractors'), where('isOpenForAssignment', '==', true), limit(50)),
      ),
    ]);
    const map = new Map<string, ContractorProfile>();
    for (const d of [...assignedSnap.docs, ...openSnap.docs]) {
      map.set(d.id, { id: d.id, ...(d.data() as Omit<ContractorProfile, 'id'>) });
    }
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contractors');
  }
}

export async function createManagedContractor(params: {
  builderId: string;
  displayName: string;
  firmName: string;
  specialization: string;
}): Promise<string> {
  const id = makeDocId('ctr');
  try {
    await setDoc(doc(db, 'contractors', id), {
      userId: id,
      createdByUid: params.builderId,
      builderId: params.builderId,
      displayName: clamp(params.displayName, 100),
      firmName: clamp(params.firmName, 120),
      specialization: clamp(params.specialization, 100),
      isOpenForAssignment: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `contractors/${id}`);
  }
}

export async function listWorkersForRole(uid: string, role: AccountRole): Promise<WorkerProfile[]> {
  try {
    if (role === 'worker') {
      const snap = await getDoc(doc(db, 'workers', uid));
      return snap.exists()
        ? [{ id: snap.id, ...(snap.data() as Omit<WorkerProfile, 'id'>) }]
        : [];
    }
    const queries =
      role === 'contractor'
        ? [
            getDocs(query(collection(db, 'workers'), where('contractorId', '==', uid), limit(50))),
            getDocs(
              query(collection(db, 'workers'), where('isOpenForAssignment', '==', true), limit(50)),
            ),
          ]
        : [
            getDocs(query(collection(db, 'workers'), where('builderId', '==', uid), limit(50))),
          ];
    const snaps = await Promise.all(queries);
    const map = new Map<string, WorkerProfile>();
    for (const s of snaps) {
      for (const d of s.docs) {
        map.set(d.id, { id: d.id, ...(d.data() as Omit<WorkerProfile, 'id'>) });
      }
    }
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'workers');
  }
}

export async function createManagedWorker(params: {
  contractorId: string;
  builderId: string;
  displayName: string;
  trade: string;
  dailyWageInr: number;
  workerCategory?: WorkerCategory;
  skills?: string[];
  experienceYears?: number;
  workProfileSummary?: string;
}): Promise<string> {
  const id = makeDocId('wrk');
  const category: WorkerCategory =
    params.workerCategory ||
    (params.trade.toLowerCase().includes('dihadi') ? 'profileless_dihadi' : 'skilled');
  try {
    await setDoc(doc(db, 'workers', id), {
      userId: id,
      createdByUid: params.contractorId,
      contractorId: params.contractorId,
      builderId: params.builderId,
      displayName: clamp(params.displayName, 100),
      trade: clamp(params.trade, 80),
      workerCategory: category,
      skills: category === 'skilled' ? sanitizeSkills(params.skills) : [],
      experienceYears:
        category === 'skilled'
          ? Math.max(0, Math.min(60, Math.round(params.experienceYears || 0)))
          : 0,
      workProfileSummary:
        category === 'skilled' ? clamp(params.workProfileSummary || '', 300) : '',
      dailyWageInr: Math.min(50000, Math.max(100, Math.round(params.dailyWageInr))),
      verificationStatus: 'Pending',
      isOpenForAssignment: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workers/${id}`);
  }
}

export async function updateSkilledWorkerProfile(params: {
  uid: string;
  displayName: string;
  trade: string;
  skills: string[];
  experienceYears: number;
  workProfileSummary: string;
  dailyWageInr: number;
}) {
  const safeTrade = clamp(params.trade || 'Skilled Construction Trade', 80);
  const safeName = clamp(params.displayName || 'Worker', 100);
  const safeSkills = sanitizeSkills(params.skills);
  const safeExp = Math.max(0, Math.min(60, Math.round(params.experienceYears || 0)));
  const safeSummary = clamp(params.workProfileSummary || '', 300);
  const safeWage = Math.min(50000, Math.max(100, Math.round(params.dailyWageInr || 950)));

  try {
    const workerRef = doc(db, 'workers', params.uid);
    const snap = await getDoc(workerRef);
    if (snap.exists()) {
      await updateDoc(workerRef, {
        displayName: safeName,
        trade: safeTrade,
        workerCategory: 'skilled',
        skills: safeSkills,
        experienceYears: safeExp,
        workProfileSummary: safeSummary,
        dailyWageInr: safeWage,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(workerRef, {
        userId: params.uid,
        createdByUid: params.uid,
        contractorId: '',
        builderId: '',
        displayName: safeName,
        trade: safeTrade,
        workerCategory: 'skilled',
        skills: safeSkills,
        experienceYears: safeExp,
        workProfileSummary: safeSummary,
        dailyWageInr: safeWage,
        verificationStatus: 'Pending',
        isOpenForAssignment: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await updateDoc(doc(db, 'users', params.uid), {
      trade: safeTrade,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workers/${params.uid}`);
  }
}

export async function batchVerifyAndLockAttendance(attendanceIds: string[]): Promise<number> {
  let lockedCount = 0;
  for (const attId of attendanceIds) {
    try {
      await updateDoc(doc(db, 'attendance', attId), {
        status: 'Verified',
        locked: true,
        updatedAt: serverTimestamp(),
      });
      lockedCount += 1;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `attendance/${attId}`);
    }
  }
  return lockedCount;
}

export async function associateWorkerWithContractor(
  workerId: string,
  contractorId: string,
  builderId: string,
  dailyWageInr: number,
) {
  try {
    await updateDoc(doc(db, 'workers', workerId), {
      contractorId,
      builderId,
      dailyWageInr: Math.min(50000, Math.max(100, Math.round(dailyWageInr))),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workers/${workerId}`);
  }
}

// --- Site Assignments ---
export async function listAssignmentsForRole(
  uid: string,
  role: AccountRole,
): Promise<SiteAssignment[]> {
  const field = role === 'builder' ? 'builderId' : role === 'contractor' ? 'contractorId' : 'workerId';
  try {
    const snap = await getDocs(
      query(collection(db, 'siteAssignments'), where(field, '==', uid), limit(50)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SiteAssignment, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'siteAssignments');
  }
}

export async function createSiteAssignment(params: {
  project: ProjectRecord;
  contractorId: string;
  contractorName: string;
  worker: WorkerProfile;
}): Promise<string> {
  const id = makeDocId('asgn');
  try {
    await setDoc(doc(db, 'siteAssignments', id), {
      projectId: params.project.id,
      projectName: clamp(params.project.name, 140),
      builderId: params.project.builderId,
      contractorId: params.contractorId,
      contractorName: clamp(params.contractorName, 100),
      workerId: params.worker.userId,
      workerName: clamp(params.worker.displayName, 100),
      trade: clamp(params.worker.trade, 80),
      dailyWageInr: params.worker.dailyWageInr,
      workerAcknowledged: false,
      status: 'Assigned',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (!params.project.workerIds.includes(params.worker.userId)) {
      await updateDoc(doc(db, 'projects', params.project.id), {
        workerIds: [...params.project.workerIds, params.worker.userId].slice(0, 100),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `siteAssignments/${id}`);
  }
}

export async function acknowledgeAssignment(assignmentId: string) {
  try {
    await updateDoc(doc(db, 'siteAssignments', assignmentId), {
      workerAcknowledged: true,
      status: 'Active',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `siteAssignments/${assignmentId}`);
  }
}

// --- Attendance ---
export async function listAttendanceForRole(
  uid: string,
  role: AccountRole,
): Promise<AttendanceRecord[]> {
  const field = role === 'builder' ? 'builderId' : role === 'contractor' ? 'contractorId' : 'workerId';
  try {
    const snap = await getDocs(
      query(collection(db, 'attendance'), where(field, '==', uid), limit(60)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'attendance');
  }
}

function makeDeterministicAttendanceId(assignmentId: string, dateKey: string): string {
  const safeAsgn = assignmentId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  const safeDate = dateKey.replace(/[^0-9-]/g, '').slice(0, 12);
  return `att_${safeAsgn}_${safeDate}`.slice(0, 120);
}

export async function createAttendanceRecord(params: {
  assignment: SiteAssignment;
  dateKey: string;
  shiftType: 'Full Day' | 'Half Day' | 'Overtime';
  recordedByUid: string;
  evidenceSource: 'Worker' | 'Contractor' | 'Builder' | 'Agnes' | 'Site Proof';
  gpsCoords?: string;
}): Promise<string> {
  const dateKey = clamp(params.dateKey, 20);
  const id = makeDeterministicAttendanceId(params.assignment.id, dateKey);
  const multiplier =
    params.shiftType === 'Half Day' ? 0.5 : params.shiftType === 'Overtime' ? 1.5 : 1;
  const wageEarnedInr = Math.round(params.assignment.dailyWageInr * multiplier);

  const attRef = doc(db, 'attendance', id);
  try {
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(attRef);
      if (existingSnap.exists()) {
        throw new Error(
          `Attendance for ${params.assignment.workerName} on ${dateKey} is already recorded. Duplicate shift creation blocked.`,
        );
      }

      const ts = serverTimestamp();
      tx.set(attRef, {
        projectId: params.assignment.projectId,
        projectName: clamp(params.assignment.projectName, 140),
        assignmentId: params.assignment.id,
        builderId: params.assignment.builderId,
        contractorId: params.assignment.contractorId,
        workerId: params.assignment.workerId,
        workerName: clamp(params.assignment.workerName, 100),
        dateKey,
        shiftType: params.shiftType,
        wageEarnedInr,
        status: 'Marked',
        workerAcknowledged: params.recordedByUid === params.assignment.workerId,
        otpVerified: false,
        otpAttestationHash: '',
        gpsCoords: clamp(params.gpsCoords || '', 80),
        evidenceSource: params.evidenceSource,
        locked: false,
        recordedByUid: params.recordedByUid,
        createdAt: ts,
        updatedAt: ts,
      });
    });
    return id;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Duplicate shift creation blocked')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, `attendance/${id}`);
  }
}

export async function confirmAttendanceWithOtp(params: {
  attendanceId: string;
  attestationHash: string;
  verifierUid: string;
  assignmentId: string;
  projectId: string;
  gpsCoords?: string;
}) {
  const { attendanceId, attestationHash, verifierUid, assignmentId, projectId, gpsCoords } = params;
  if (!/^bbatt_[a-f0-9]{48}$/.test(attestationHash)) {
    throw new Error('Invalid server OTP attestation format. Attendance was not updated.');
  }

  const attRef = doc(db, 'attendance', attendanceId);
  const auditRef = doc(db, 'agnesAuditLogs', makeDocId('aglog'));

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(attRef);
      if (!snap.exists()) {
        throw new Error('Attendance record not found.');
      }

      const data = snap.data() as Omit<AttendanceRecord, 'id'>;
      if (data.locked || data.status === 'Verified') {
        throw new Error('Finalized attendance is locked and cannot be overwritten.');
      }
      if (data.otpVerified) {
        throw new Error('Attendance has already been OTP-confirmed. Duplicate confirmation blocked.');
      }
      if (
        data.workerId !== verifierUid ||
        data.assignmentId !== assignmentId ||
        data.projectId !== projectId
      ) {
        throw new Error(
          'Authenticated worker or assignment binding does not match this attendance record.',
        );
      }

      const ts = serverTimestamp();
      tx.update(attRef, {
        workerAcknowledged: true,
        otpVerified: true,
        otpAttestationHash: clamp(attestationHash, 64),
        status: 'OTP Confirmed',
        gpsCoords: clamp(gpsCoords || data.gpsCoords || '', 80),
        updatedAt: ts,
      });

      // Preserve tamper-evident append-only audit trail inside the exact same transaction
      tx.set(auditRef, {
        actorUid: verifierUid,
        builderId: data.builderId || '',
        contractorId: data.contractorId || '',
        workerId: data.workerId || '',
        actionType: 'ATTENDANCE_OTP_VERIFIED',
        summary: clamp(
          `Worker confirmed ${data.shiftType} shift on ${data.dateKey} for ${data.projectName} via server-verified 6-digit OTP.`,
          800,
        ),
        requiresHumanReview: false,
        createdAt: ts,
      });
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('cannot be overwritten') ||
        err.message.includes('Duplicate confirmation blocked') ||
        err.message.includes('does not match') ||
        err.message.includes('not found'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${attendanceId}`);
  }
}

export async function workerAcknowledgeAttendance(attendanceId: string, gpsCoords?: string) {
  try {
    await updateDoc(doc(db, 'attendance', attendanceId), {
      workerAcknowledged: true,
      gpsCoords: clamp(gpsCoords || '', 80),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${attendanceId}`);
  }
}

export async function builderReviewAttendance(
  attendanceId: string,
  decision: 'Verified' | 'Flagged',
  reviewerUid?: string,
) {
  const attRef = doc(db, 'attendance', attendanceId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(attRef);
      if (!snap.exists()) {
        throw new Error('Attendance record not found.');
      }
      const data = snap.data() as Omit<AttendanceRecord, 'id'>;
      if (data.locked || data.status === 'Verified') {
        throw new Error('Verified attendance is finalized and locked against further edits.');
      }

      const ts = serverTimestamp();
      tx.update(attRef, {
        status: decision,
        locked: decision === 'Verified',
        updatedAt: ts,
      });

      if (reviewerUid) {
        const auditRef = doc(db, 'agnesAuditLogs', makeDocId('aglog'));
        tx.set(auditRef, {
          actorUid: reviewerUid,
          builderId: data.builderId || '',
          contractorId: data.contractorId || '',
          workerId: data.workerId || '',
          actionType: decision === 'Verified' ? 'ATTENDANCE_BUILDER_LOCKED' : 'ATTENDANCE_FLAGGED',
          summary: clamp(
            `Builder marked attendance (${data.dateKey}, ${data.workerName}) as ${decision}.`,
            800,
          ),
          requiresHumanReview: decision === 'Flagged',
          createdAt: ts,
        });
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('locked against further edits')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${attendanceId}`);
  }
}

// --- Work Records & Proofs ---
export async function listWorkRecordsForRole(uid: string, role: AccountRole): Promise<WorkRecord[]> {
  const field = role === 'builder' ? 'builderId' : role === 'contractor' ? 'contractorId' : 'workerId';
  try {
    const snap = await getDocs(
      query(collection(db, 'workRecords'), where(field, '==', uid), limit(50)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'workRecords');
  }
}

export async function createWorkRecord(params: {
  assignment: SiteAssignment;
  taskTitle: string;
  workSummary: string;
  agreedWageInr: number;
  dateKey: string;
}): Promise<string> {
  const id = makeDocId('wrkrec');
  try {
    await setDoc(doc(db, 'workRecords', id), {
      projectId: params.assignment.projectId,
      projectName: clamp(params.assignment.projectName, 140),
      assignmentId: params.assignment.id,
      builderId: params.assignment.builderId,
      contractorId: params.assignment.contractorId,
      workerId: params.assignment.workerId,
      workerName: clamp(params.assignment.workerName, 100),
      taskTitle: clamp(params.taskTitle, 160),
      workSummary: clamp(params.workSummary, 800),
      dateKey: clamp(params.dateKey, 20),
      agreedWageInr: Math.max(0, Math.min(500000, Math.round(params.agreedWageInr))),
      builderReviewStatus: 'Pending',
      workerAcknowledged: false,
      otpVerified: false,
      discrepancyNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workRecords/${id}`);
  }
}

export async function builderReviewWorkRecord(
  workRecordId: string,
  decision: 'Approved' | 'Flagged',
  discrepancyNote = '',
) {
  try {
    await updateDoc(doc(db, 'workRecords', workRecordId), {
      builderReviewStatus: decision,
      discrepancyNote: clamp(discrepancyNote, 400),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workRecords/${workRecordId}`);
  }
}

export async function createWorkProof(params: {
  projectId: string;
  workRecordId: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  submittedByUid: string;
  sourceType: WorkProof['sourceType'];
  caption: string;
  gpsCoords?: string;
  agnesVisionSummary?: string;
}): Promise<string> {
  const id = makeDocId('proof');
  try {
    await setDoc(doc(db, 'workProofs', id), {
      projectId: params.projectId,
      workRecordId: params.workRecordId,
      builderId: params.builderId,
      contractorId: params.contractorId,
      workerId: params.workerId,
      submittedByUid: params.submittedByUid,
      sourceType: params.sourceType,
      caption: clamp(params.caption, 300),
      gpsCoords: clamp(params.gpsCoords || '', 80),
      agnesVisionSummary: clamp(params.agnesVisionSummary || '', 1000),
      reviewStatus: params.agnesVisionSummary ? 'Under Review' : 'Pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workProofs/${id}`);
  }
}

// --- Payments & Append-Only Payment Events ---
export async function listPaymentsForRole(uid: string, role: AccountRole): Promise<PaymentRecord[]> {
  const field = role === 'builder' ? 'builderId' : role === 'contractor' ? 'contractorId' : 'workerId';
  try {
    const snap = await getDocs(
      query(collection(db, 'payments'), where(field, '==', uid), limit(60)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'payments');
  }
}

export async function listPaymentEventsForRole(
  uid: string,
  role: AccountRole,
): Promise<PaymentEvent[]> {
  const field = role === 'builder' ? 'builderId' : role === 'contractor' ? 'contractorId' : 'workerId';
  try {
    const snap = await getDocs(
      query(collection(db, 'paymentEvents'), where(field, '==', uid), limit(60)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentEvent, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'paymentEvents');
  }
}

export async function createPaymentRecord(params: {
  workerId: string;
  workerName: string;
  contractorId: string;
  contractorName: string;
  builderId: string;
  projectId: string;
  projectName: string;
  workRecordId?: string;
  amountInr: number;
  initialStatus?: 'Created' | 'Pending';
}): Promise<{ id: string; internalPaymentId: string }> {
  const id = makeDocId('pay');
  const internalPaymentId = `BBPAY_${Date.now().toString(36).toUpperCase()}`;
  const status = params.initialStatus || 'Created';

  try {
    await setDoc(doc(db, 'payments', id), {
      internalPaymentId,
      razorpayOrderId: '',
      razorpayPaymentId: '',
      workerId: params.workerId,
      workerName: clamp(params.workerName, 100),
      contractorId: params.contractorId,
      contractorName: clamp(params.contractorName, 100),
      builderId: params.builderId,
      projectId: params.projectId,
      projectName: clamp(params.projectName, 140),
      workRecordId: params.workRecordId || '',
      amountInr: Math.max(1, Math.min(500000, Math.round(params.amountInr))),
      currency: 'INR',
      status,
      transactionReference: '',
      verificationHash: '',
      routeMode: 'collection_pending_route_onboarding',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await appendPaymentEvent({
      paymentId: id,
      workerId: params.workerId,
      contractorId: params.contractorId,
      builderId: params.builderId,
      actorUid: params.contractorId,
      eventType: 'PAYMENT_RECORD_CREATED',
      statusAfter: status,
      details: `Initiated ₹${Math.round(params.amountInr)} wage payment for ${params.workerName}.`,
    });

    return { id, internalPaymentId };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `payments/${id}`);
  }
}

export async function updatePaymentAfterGateway(
  paymentId: string,
  updates: {
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    status: PaymentStatus;
    transactionReference?: string;
    verificationHash?: string;
    routeMode?: string;
  },
) {
  try {
    await updateDoc(doc(db, 'payments', paymentId), {
      ...stripUndefined(updates),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${paymentId}`);
  }
}

export async function builderFlagPaymentUnderReview(paymentId: string) {
  try {
    await updateDoc(doc(db, 'payments', paymentId), {
      status: 'Under Review',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${paymentId}`);
  }
}

export async function appendPaymentEvent(params: {
  paymentId: string;
  workerId: string;
  contractorId: string;
  builderId: string;
  actorUid: string;
  eventType: string;
  statusAfter: PaymentStatus;
  details: string;
}) {
  const id = makeDocId('pevt');
  try {
    await setDoc(doc(db, 'paymentEvents', id), {
      paymentId: params.paymentId,
      workerId: params.workerId,
      contractorId: params.contractorId,
      builderId: params.builderId,
      actorUid: params.actorUid,
      eventType: clamp(params.eventType, 64),
      statusAfter: params.statusAfter,
      details: clamp(params.details, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `paymentEvents/${id}`);
  }
}

// --- Disputes ---
export async function listDisputesForRole(uid: string, role: AccountRole): Promise<DisputeRecord[]> {
  const field = role === 'builder' ? 'builderId' : role === 'contractor' ? 'contractorId' : 'workerId';
  try {
    const snap = await getDocs(
      query(collection(db, 'disputes'), where(field, '==', uid), limit(50)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DisputeRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'disputes');
  }
}

export async function createDisputeRecord(params: {
  projectId: string;
  projectName: string;
  builderId: string;
  contractorId: string;
  workerId: string;
  raisedByUid: string;
  raisedByName: string;
  category: DisputeRecord['category'];
  title: string;
  description: string;
  disputedAmountInr: number;
}): Promise<string> {
  const id = makeDocId('disp');
  try {
    await setDoc(doc(db, 'disputes', id), {
      projectId: params.projectId,
      projectName: clamp(params.projectName, 140),
      builderId: params.builderId,
      contractorId: params.contractorId,
      workerId: params.workerId,
      raisedByUid: params.raisedByUid,
      raisedByName: clamp(params.raisedByName, 100),
      category: params.category,
      title: clamp(params.title, 160),
      description: clamp(params.description, 1500),
      disputedAmountInr: Math.max(0, Math.min(500000, Math.round(params.disputedAmountInr))),
      status: 'Open',
      contractorResponse: '',
      agnesSummary: '',
      agnesRecommendation: '',
      requiresHumanReview: params.disputedAmountInr > 0 || params.category === 'Unpaid Wages',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `disputes/${id}`);
  }
}

export async function updateDisputeMediation(
  disputeId: string,
  updates: {
    contractorResponse?: string;
    agnesSummary?: string;
    agnesRecommendation?: string;
    status: DisputeRecord['status'];
    requiresHumanReview: boolean;
  },
) {
  try {
    await updateDoc(doc(db, 'disputes', disputeId), {
      ...stripUndefined(updates),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `disputes/${disputeId}`);
  }
}

// --- Verification Records ---
export async function listVerificationRecordsForUser(
  uid: string,
  role: AccountRole,
): Promise<VerificationRecord[]> {
  const field = role === 'worker' ? 'workerId' : 'contractorId';
  try {
    const snap = await getDocs(
      query(collection(db, 'verificationRecords'), where(field, '==', uid), limit(30)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VerificationRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'verificationRecords');
  }
}

export async function createVerificationRecord(params: {
  workerId: string;
  workerName: string;
  contractorId?: string;
  documentType: VerificationRecord['documentType'];
  maskedLast4: string;
  verificationMode: VerificationRecord['verificationMode'];
  status: 'Pending' | 'Under Review';
  agnesVisionNote?: string;
}): Promise<string> {
  const id = makeDocId('ver');
  try {
    await setDoc(doc(db, 'verificationRecords', id), {
      workerId: params.workerId,
      workerName: clamp(params.workerName, 100),
      contractorId: params.contractorId || '',
      documentType: params.documentType,
      maskedLast4: params.maskedLast4.replace(/\D/g, '').slice(-4).padStart(4, '0'),
      verificationMode: params.verificationMode,
      status: params.status,
      agnesVisionNote: clamp(params.agnesVisionNote || '', 1000),
      reviewerNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `verificationRecords/${id}`);
  }
}

export async function updateWorkerVerificationStatus(
  workerId: string,
  status: VerificationStatus,
) {
  try {
    await updateDoc(doc(db, 'workers', workerId), {
      verificationStatus: status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workers/${workerId}`);
  }
}

// --- Notifications & Messages ---
export async function listNotificationsForUser(uid: string): Promise<NotificationRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(40)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

export async function sendNotification(params: {
  recipientId: string;
  senderId: string;
  title: string;
  body: string;
  category: NotificationRecord['category'];
}) {
  const id = makeDocId('notif');
  try {
    await setDoc(doc(db, 'notifications', id), {
      recipientId: params.recipientId,
      senderId: params.senderId,
      title: clamp(params.title, 140),
      body: clamp(params.body, 500),
      category: params.category,
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function markNotificationRead(notificationId: string) {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function listMessagesForUser(uid: string): Promise<MessageRecord[]> {
  try {
    const [sentSnap, recvSnap] = await Promise.all([
      getDocs(query(collection(db, 'messages'), where('senderId', '==', uid), limit(40))),
      getDocs(query(collection(db, 'messages'), where('recipientId', '==', uid), limit(40))),
    ]);
    const map = new Map<string, MessageRecord>();
    for (const d of [...sentSnap.docs, ...recvSnap.docs]) {
      map.set(d.id, { id: d.id, ...(d.data() as Omit<MessageRecord, 'id'>) });
    }
    return Array.from(map.values()).sort(
      (a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'messages');
  }
}

export async function sendMessageRecord(params: {
  projectId: string;
  senderId: string;
  senderName: string;
  senderRole: AccountRole;
  recipientId: string;
  recipientName: string;
  body: string;
}) {
  const id = makeDocId('msg');
  try {
    await setDoc(doc(db, 'messages', id), {
      projectId: params.projectId,
      senderId: params.senderId,
      senderName: clamp(params.senderName, 100),
      senderRole: params.senderRole,
      recipientId: params.recipientId,
      recipientName: clamp(params.recipientName, 100),
      body: clamp(params.body, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `messages/${id}`);
  }
}

// --- Agnes Cases & Append-Only Audit Logs ---
export async function listAgnesCasesForRole(
  uid: string,
  role: AccountRole,
): Promise<AgnesCaseRecord[]> {
  const field = role === 'builder' ? 'builderId' : role === 'contractor' ? 'contractorId' : 'workerId';
  try {
    const [scopedSnap, ownSnap] = await Promise.all([
      getDocs(query(collection(db, 'agnesCases'), where(field, '==', uid), limit(30))),
      getDocs(query(collection(db, 'agnesCases'), where('createdByUid', '==', uid), limit(30))),
    ]);
    const map = new Map<string, AgnesCaseRecord>();
    for (const d of [...scopedSnap.docs, ...ownSnap.docs]) {
      map.set(d.id, { id: d.id, ...(d.data() as Omit<AgnesCaseRecord, 'id'>) });
    }
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'agnesCases');
  }
}

export async function listAgnesAuditLogs(uid: string): Promise<AgnesAuditLogRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'agnesAuditLogs'), where('actorUid', '==', uid), limit(40)),
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AgnesAuditLogRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'agnesAuditLogs');
  }
}

export async function saveAgnesCaseAndAudit(params: {
  createdByUid: string;
  projectId?: string;
  builderId?: string;
  contractorId?: string;
  workerId?: string;
  caseType: AgnesCaseRecord['caseType'];
  riskLevel: AgnesCaseRecord['riskLevel'];
  category: string;
  summary: string;
  recommendedAction: string;
  requiresHumanReview: boolean;
}) {
  const caseId = makeDocId('agcase');
  const logId = makeDocId('aglog');
  const ts = serverTimestamp();

  const batch = writeBatch(db);
  batch.set(doc(db, 'agnesCases', caseId), {
    projectId: params.projectId || '',
    builderId: params.builderId || '',
    contractorId: params.contractorId || '',
    workerId: params.workerId || '',
    createdByUid: params.createdByUid,
    caseType: params.caseType,
    riskLevel: params.riskLevel,
    category: clamp(params.category, 120),
    summary: clamp(params.summary, 1500),
    recommendedAction: clamp(params.recommendedAction, 1000),
    requiresHumanReview: params.requiresHumanReview,
    status: params.requiresHumanReview ? 'Under Human Review' : 'Open',
    createdAt: ts,
    updatedAt: ts,
  });

  batch.set(doc(db, 'agnesAuditLogs', logId), {
    actorUid: params.createdByUid,
    builderId: params.builderId || '',
    contractorId: params.contractorId || '',
    workerId: params.workerId || '',
    actionType: `AGNES_${params.caseType.toUpperCase()}`,
    summary: clamp(`${params.category}: ${params.summary}`, 800),
    requiresHumanReview: params.requiresHumanReview,
    createdAt: ts,
  });

  try {
    await batch.commit();
    return caseId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `agnesCases/${caseId}`);
  }
}

// --- Agnes Persistent Conversations (Strict Owner-Only Isolation) ---
export async function listAgnesConversations(uid: string): Promise<AgnesConversationRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'agnesConversations'), where('ownerUid', '==', uid), limit(30)),
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AgnesConversationRecord, 'id'>) }))
      .filter((conv) => !conv.archived)
      .sort(
        (a, b) =>
          (b.updatedAt?.toMillis() || b.createdAt?.toMillis() || 0) -
          (a.updatedAt?.toMillis() || a.createdAt?.toMillis() || 0),
      );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'agnesConversations');
  }
}

export async function createAgnesConversation(params: {
  ownerUid: string;
  role: AccountRole;
  title?: string;
}): Promise<AgnesConversationRecord> {
  const id = makeDocId('agconv');
  const safeTitle = clamp(params.title || 'New Agnes Conversation', 120) || 'New Agnes Conversation';
  const ts = serverTimestamp();

  try {
    await setDoc(doc(db, 'agnesConversations', id), {
      ownerUid: params.ownerUid,
      role: params.role,
      title: safeTitle,
      lastMessagePreview: '',
      messageCount: 0,
      archived: false,
      createdAt: ts,
      updatedAt: ts,
    });
    return {
      id,
      ownerUid: params.ownerUid,
      role: params.role,
      title: safeTitle,
      lastMessagePreview: '',
      messageCount: 0,
      archived: false,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `agnesConversations/${id}`);
  }
}

export async function listAgnesConversationMessages(
  conversationId: string,
  ownerUid: string,
): Promise<AgnesConversationMessageRecord[]> {
  const path = `agnesConversations/${conversationId}/messages`;
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ownerUid', '==', ownerUid), limit(80)),
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AgnesConversationMessageRecord, 'id'>) }))
      .sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function appendAgnesConversationMessage(params: {
  conversationId: string;
  ownerUid: string;
  sender: 'user' | 'agnes';
  text: string;
  model?: string;
  provider?: '' | 'agnes' | 'gemini';
  toolsUsed?: string[];
  nextMessageCount: number;
  nextTitle?: string;
}): Promise<string> {
  const messageId = makeDocId('agmsg');
  const safeText = clamp(params.text, 8000) || '.';
  const safePreview = clamp(safeText.replace(/\s+/g, ' '), 240);
  const safeCount = Math.max(0, Math.min(5000, Math.round(params.nextMessageCount)));
  const safeTools = (params.toolsUsed || [])
    .slice(0, 8)
    .map((t) => clamp(t, 80))
    .filter(Boolean);
  const ts = serverTimestamp();

  const batch = writeBatch(db);
  batch.set(doc(db, 'agnesConversations', params.conversationId, 'messages', messageId), {
    conversationId: params.conversationId,
    ownerUid: params.ownerUid,
    sender: params.sender,
    text: safeText,
    model: clamp(params.model || '', 80),
    provider: params.provider === 'agnes' || params.provider === 'gemini' ? params.provider : '',
    toolsUsed: safeTools,
    createdAt: ts,
  });

  const cleanTitle = params.nextTitle ? clamp(params.nextTitle, 120) : '';
  if (cleanTitle) {
    batch.update(doc(db, 'agnesConversations', params.conversationId), {
      title: cleanTitle,
      lastMessagePreview: safePreview,
      messageCount: safeCount,
      updatedAt: ts,
    });
  } else {
    batch.update(doc(db, 'agnesConversations', params.conversationId), {
      lastMessagePreview: safePreview,
      messageCount: safeCount,
      updatedAt: ts,
    });
  }

  try {
    await batch.commit();
    return messageId;
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `agnesConversations/${params.conversationId}/messages/${messageId}`,
    );
  }
}

export async function archiveAgnesConversation(conversationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'agnesConversations', conversationId), {
      archived: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `agnesConversations/${conversationId}`);
  }
}


// --- Feedback Intelligence (/feedbackEntries) ---
export async function listFeedbackEntriesForUser(uid: string): Promise<FeedbackEntryRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'feedbackEntries'), where('authorUid', '==', uid), limit(50)),
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<FeedbackEntryRecord, 'id'>) }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'feedbackEntries');
  }
}

export async function createFeedbackEntry(params: {
  authorUid: string;
  authorName: string;
  authorRole: AccountRole;
  authorPersona: DemoPersonaId;
  projectId?: string;
  projectName?: string;
  category: FeedbackCategory;
  rating: number;
  comment: string;
}): Promise<string> {
  const id = makeDocId('fbk');
  const safeRating = Math.min(5, Math.max(1, Math.round(params.rating)));
  try {
    await setDoc(doc(db, 'feedbackEntries', id), {
      authorUid: params.authorUid,
      authorName: clamp(params.authorName || 'Site Member', 100),
      authorRole: params.authorRole,
      authorPersona: params.authorPersona,
      projectId: params.projectId ? clamp(params.projectId, 128) : '',
      projectName: params.projectName ? clamp(params.projectName, 140) : '',
      category: params.category,
      rating: safeRating,
      comment: clamp(params.comment, 600),
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `feedbackEntries/${id}`);
  }
}

function getYesterdayDateKey(): string {
  const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Explicit user-triggered interconnected 4-persona demo site setup (strictly bound to current user's UID
// so switching across Builder, Contractor, Skilled Worker, and Profile-Less Dihadi Worker stays 100% consistent)
export async function bootstrapConnectedSiteWorkspace(params: {
  uid: string;
  displayName: string;
  role: AccountRole;
}) {
  const ts = serverTimestamp();
  const todayKey = getTodayDateKey();
  const yesterdayKey = getYesterdayDateKey();

  const projectPrimaryId = makeDocId('proj');
  const projectSecondaryId = makeDocId('proj');
  const contractorPrimaryId = makeDocId('ctr');
  const contractorSecondaryId = makeDocId('ctr');
  const skilledWorkerDocId = makeDocId('wrk');
  const skilledCarpenterDocId = makeDocId('wrk');
  const dihadiWorkerDocId = makeDocId('wrk');
  const skilledAssignmentId = makeDocId('asgn');
  const carpenterAssignmentId = makeDocId('asgn');
  const dihadiAssignmentId = makeDocId('asgn');

  const lockedSkilledAttId = makeDeterministicAttendanceId(skilledAssignmentId, yesterdayKey);
  const lockedCarpenterAttId = makeDeterministicAttendanceId(carpenterAssignmentId, yesterdayKey);
  const lockedDihadiAttId = makeDeterministicAttendanceId(dihadiAssignmentId, yesterdayKey);
  const todaySkilledAttId = makeDeterministicAttendanceId(skilledAssignmentId, todayKey);
  const todayDihadiAttId = makeDeterministicAttendanceId(dihadiAssignmentId, todayKey);

  const skilledWorkRecordId = makeDocId('wrkrec');
  const dihadiWorkRecordId = makeDocId('wrkrec');
  const skilledPaymentId = makeDocId('pay');
  const dihadiPaymentId = makeDocId('pay');
  const skilledPaymentEventId = makeDocId('pevt');
  const dihadiPaymentEventId = makeDocId('pevt');
  const skilledDisputeId = makeDocId('disp');
  const dihadiDisputeId = makeDocId('disp');

  const builderDisplay =
    params.role === 'builder' ? clamp(params.displayName, 100) : 'Rajeshwar Kulkarni · Apex Infra';
  const contractorDisplay =
    params.role === 'contractor' ? clamp(params.displayName, 100) : 'Deshmukh Civil Works LLP';

  // Step 1: Commit projects, contractors, and workers (2 Skilled + 1 Profile-Less Dihadi)
  const projectsBatch = writeBatch(db);
  projectsBatch.set(doc(db, 'projects', projectPrimaryId), {
    builderId: params.uid,
    builderName: builderDisplay,
    name: 'CodeRED Horizon Tower — Block B',
    siteLocation: 'Whitefield East Corridor, Bengaluru',
    siteCode: 'CR-HTB-26',
    budgetInr: 45000000,
    progressPercent: 48,
    status: 'Active',
    contractorIds: [params.uid, contractorPrimaryId],
    workerIds: [params.uid, skilledWorkerDocId, skilledCarpenterDocId],
    createdAt: ts,
    updatedAt: ts,
  });

  projectsBatch.set(doc(db, 'projects', projectSecondaryId), {
    builderId: params.uid,
    builderName: builderDisplay,
    name: 'Metro Depot Phase II — Pier Yard',
    siteLocation: 'Hebbal Outer Ring Road, Bengaluru',
    siteCode: 'MD-PY2-26',
    budgetInr: 28000000,
    progressPercent: 64,
    status: 'Active',
    contractorIds: [params.uid, contractorSecondaryId],
    workerIds: [params.uid, dihadiWorkerDocId],
    createdAt: ts,
    updatedAt: ts,
  });

  projectsBatch.set(doc(db, 'contractors', contractorPrimaryId), {
    userId: contractorPrimaryId,
    createdByUid: params.uid,
    builderId: params.uid,
    displayName: 'Vikram Deshmukh',
    firmName: 'Deshmukh Civil Works LLP',
    specialization: 'RCC & Structural Framing',
    isOpenForAssignment: false,
    createdAt: ts,
    updatedAt: ts,
  });

  projectsBatch.set(doc(db, 'contractors', contractorSecondaryId), {
    userId: contractorSecondaryId,
    createdByUid: params.uid,
    builderId: params.uid,
    displayName: 'Suresh Naidu',
    firmName: 'Naidu Site Logistics',
    specialization: 'Formwork & Daily Dihadi Crew',
    isOpenForAssignment: false,
    createdAt: ts,
    updatedAt: ts,
  });

  projectsBatch.set(doc(db, 'workers', skilledWorkerDocId), {
    userId: skilledWorkerDocId,
    createdByUid: params.uid,
    contractorId: params.uid,
    builderId: params.uid,
    displayName: 'Ramesh Kumar Yadav',
    trade: 'Structural Steel & Bar Bending',
    workerCategory: 'skilled',
    skills: ['Rebar Tying', 'Stirrup Bending', 'Blueprint Reading', 'Column Alignment'],
    experienceYears: 7,
    workProfileSummary:
      '7+ years RCC bar-bending and structural column cage specialist across Bengaluru towers.',
    dailyWageInr: 950,
    verificationStatus: 'Verified',
    isOpenForAssignment: false,
    createdAt: ts,
    updatedAt: ts,
  });

  projectsBatch.set(doc(db, 'workers', skilledCarpenterDocId), {
    userId: skilledCarpenterDocId,
    createdByUid: params.uid,
    contractorId: params.uid,
    builderId: params.uid,
    displayName: 'Imran Ansari',
    trade: 'Formwork & Shuttering Carpenter',
    workerCategory: 'skilled',
    skills: ['Slab Shuttering', 'Centering', 'Plumb Leveling'],
    experienceYears: 5,
    workProfileSummary: '5 years commercial slab shuttering and high-rise formwork installation.',
    dailyWageInr: 880,
    verificationStatus: 'Verified',
    isOpenForAssignment: false,
    createdAt: ts,
    updatedAt: ts,
  });

  projectsBatch.set(doc(db, 'workers', dihadiWorkerDocId), {
    userId: dihadiWorkerDocId,
    createdByUid: params.uid,
    contractorId: params.uid,
    builderId: params.uid,
    displayName: 'Sunil Paswan',
    trade: 'Daily-Wage Dihadi Helper (Zero-Profile)',
    workerCategory: 'profileless_dihadi',
    skills: [],
    experienceYears: 0,
    workProfileSummary: '',
    dailyWageInr: 650,
    verificationStatus: 'Pending',
    isOpenForAssignment: false,
    createdAt: ts,
    updatedAt: ts,
  });

  try {
    await projectsBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `projects/${projectPrimaryId}`);
  }

  // Step 2: Commit interconnected siteAssignments (2 Skilled + 1 Profile-Less Dihadi)
  const assignBatch = writeBatch(db);
  assignBatch.set(doc(db, 'siteAssignments', skilledAssignmentId), {
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    builderId: params.uid,
    contractorId: params.uid,
    contractorName: contractorDisplay,
    workerId: params.uid,
    workerName: 'Ramesh Kumar Yadav',
    trade: 'Structural Steel & Bar Bending',
    dailyWageInr: 950,
    workerAcknowledged: true,
    status: 'Active',
    createdAt: ts,
    updatedAt: ts,
  });

  assignBatch.set(doc(db, 'siteAssignments', carpenterAssignmentId), {
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    builderId: params.uid,
    contractorId: params.uid,
    contractorName: contractorDisplay,
    workerId: params.uid,
    workerName: 'Imran Ansari',
    trade: 'Formwork & Shuttering Carpenter',
    dailyWageInr: 880,
    workerAcknowledged: true,
    status: 'Active',
    createdAt: ts,
    updatedAt: ts,
  });

  assignBatch.set(doc(db, 'siteAssignments', dihadiAssignmentId), {
    projectId: projectSecondaryId,
    projectName: 'Metro Depot Phase II — Pier Yard',
    builderId: params.uid,
    contractorId: params.uid,
    contractorName: 'Naidu Site Logistics',
    workerId: params.uid,
    workerName: 'Sunil Paswan',
    trade: 'Daily-Wage Dihadi Helper (Zero-Profile)',
    dailyWageInr: 650,
    workerAcknowledged: true,
    status: 'Active',
    createdAt: ts,
    updatedAt: ts,
  });

  try {
    await assignBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `siteAssignments/${skilledAssignmentId}`);
  }

  // Step 3: Commit 5 interconnected Attendance shifts, 2 Work Records, 2 Payments + Events, and 2 Disputes
  const opsBatch = writeBatch(db);

  opsBatch.set(doc(db, 'attendance', lockedSkilledAttId), {
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    assignmentId: skilledAssignmentId,
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    workerName: 'Ramesh Kumar Yadav',
    dateKey: yesterdayKey,
    shiftType: 'Full Day',
    wageEarnedInr: 950,
    status: 'Marked',
    workerAcknowledged: true,
    otpVerified: false,
    otpAttestationHash: '',
    gpsCoords: '12.9698, 77.7500',
    evidenceSource: 'Contractor',
    locked: false,
    recordedByUid: params.uid,
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'attendance', lockedCarpenterAttId), {
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    assignmentId: carpenterAssignmentId,
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    workerName: 'Imran Ansari',
    dateKey: yesterdayKey,
    shiftType: 'Overtime',
    wageEarnedInr: 1320,
    status: 'Marked',
    workerAcknowledged: true,
    otpVerified: false,
    otpAttestationHash: '',
    gpsCoords: '12.9698, 77.7500',
    evidenceSource: 'Contractor',
    locked: false,
    recordedByUid: params.uid,
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'attendance', lockedDihadiAttId), {
    projectId: projectSecondaryId,
    projectName: 'Metro Depot Phase II — Pier Yard',
    assignmentId: dihadiAssignmentId,
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    workerName: 'Sunil Paswan',
    dateKey: yesterdayKey,
    shiftType: 'Full Day',
    wageEarnedInr: 650,
    status: 'Marked',
    workerAcknowledged: true,
    otpVerified: false,
    otpAttestationHash: '',
    gpsCoords: '13.0358, 77.5970',
    evidenceSource: 'Worker',
    locked: false,
    recordedByUid: params.uid,
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'attendance', todaySkilledAttId), {
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    assignmentId: skilledAssignmentId,
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    workerName: 'Ramesh Kumar Yadav',
    dateKey: todayKey,
    shiftType: 'Full Day',
    wageEarnedInr: 950,
    status: 'Marked',
    workerAcknowledged: false,
    otpVerified: false,
    otpAttestationHash: '',
    gpsCoords: '12.9698, 77.7500',
    evidenceSource: 'Contractor',
    locked: false,
    recordedByUid: params.uid,
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'attendance', todayDihadiAttId), {
    projectId: projectSecondaryId,
    projectName: 'Metro Depot Phase II — Pier Yard',
    assignmentId: dihadiAssignmentId,
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    workerName: 'Sunil Paswan',
    dateKey: todayKey,
    shiftType: 'Full Day',
    wageEarnedInr: 650,
    status: 'Marked',
    workerAcknowledged: true,
    otpVerified: false,
    otpAttestationHash: '',
    gpsCoords: '13.0358, 77.5970',
    evidenceSource: 'Worker',
    locked: false,
    recordedByUid: params.uid,
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'workRecords', skilledWorkRecordId), {
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    assignmentId: skilledAssignmentId,
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    workerName: 'Ramesh Kumar Yadav',
    taskTitle: 'Level 6 Column Rebar Tying & Stirrup Alignment',
    workSummary: 'Completed 14 structural columns along Grid C4-C10 with cover block checks.',
    dateKey: todayKey,
    agreedWageInr: 950,
    builderReviewStatus: 'Pending',
    workerAcknowledged: true,
    otpVerified: false,
    discrepancyNote: '',
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'workRecords', dihadiWorkRecordId), {
    projectId: projectSecondaryId,
    projectName: 'Metro Depot Phase II — Pier Yard',
    assignmentId: dihadiAssignmentId,
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    workerName: 'Sunil Paswan',
    taskTitle: 'Pier Cap Aggregate Staging & Site Clearing (Dihadi)',
    workSummary: 'Completed full-day material staging at Pier P-18 with zero-profile daily check-in.',
    dateKey: yesterdayKey,
    agreedWageInr: 650,
    builderReviewStatus: 'Pending',
    workerAcknowledged: true,
    otpVerified: false,
    discrepancyNote: '',
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'payments', skilledPaymentId), {
    internalPaymentId: skilledPaymentId,
    workerId: params.uid,
    workerName: 'Ramesh Kumar Yadav',
    contractorId: params.uid,
    contractorName: contractorDisplay,
    builderId: params.uid,
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    workRecordId: skilledWorkRecordId,
    amountInr: 950,
    currency: 'INR',
    status: 'Pending',
    routeMode: 'demo_simulated_settlement',
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'payments', dihadiPaymentId), {
    internalPaymentId: dihadiPaymentId,
    workerId: params.uid,
    workerName: 'Sunil Paswan',
    contractorId: params.uid,
    contractorName: 'Naidu Site Logistics',
    builderId: params.uid,
    projectId: projectSecondaryId,
    projectName: 'Metro Depot Phase II — Pier Yard',
    workRecordId: dihadiWorkRecordId,
    amountInr: 650,
    currency: 'INR',
    status: 'Pending',
    routeMode: 'demo_simulated_settlement',
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'paymentEvents', skilledPaymentEventId), {
    paymentId: skilledPaymentId,
    workerId: params.uid,
    contractorId: params.uid,
    builderId: params.uid,
    actorUid: params.uid,
    eventType: 'DEMO_WAGE_LOCKED_PAYOUT_QUEUED',
    statusAfter: 'Pending',
    details: 'Queued ₹950 locked shift wage for Ramesh Kumar Yadav (Skilled · Demo Workspace).',
    createdAt: ts,
  });

  opsBatch.set(doc(db, 'paymentEvents', dihadiPaymentEventId), {
    paymentId: dihadiPaymentId,
    workerId: params.uid,
    contractorId: params.uid,
    builderId: params.uid,
    actorUid: params.uid,
    eventType: 'DEMO_DIHADI_WAGE_QUEUED',
    statusAfter: 'Pending',
    details: 'Queued ₹650 locked daily dihadi wage for Sunil Paswan (Zero-Profile · Demo Workspace).',
    createdAt: ts,
  });

  opsBatch.set(doc(db, 'disputes', skilledDisputeId), {
    projectId: projectPrimaryId,
    projectName: 'CodeRED Horizon Tower — Block B',
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    raisedByUid: params.uid,
    raisedByName: 'Ramesh Kumar Yadav',
    category: 'Unpaid Wages',
    title: 'Overtime 2-Hour Concrete Pour Difference',
    description:
      'Logged 2 extra hours during the Level 6 concrete pour with site supervisor present, but daily ledger only reflects base ₹950 shift without ₹300 overtime adjustment.',
    disputedAmountInr: 300,
    status: 'Open',
    requiresHumanReview: true,
    createdAt: ts,
    updatedAt: ts,
  });

  opsBatch.set(doc(db, 'disputes', dihadiDisputeId), {
    projectId: projectSecondaryId,
    projectName: 'Metro Depot Phase II — Pier Yard',
    builderId: params.uid,
    contractorId: params.uid,
    workerId: params.uid,
    raisedByUid: params.uid,
    raisedByName: 'Sunil Paswan',
    category: 'Attendance Mismatch',
    title: 'Morning Shift Check-In Marked Half Day Instead of Full Day',
    description:
      'Completed full day from 8:00 AM to 5:30 PM at Pier Yard P-18, requesting human review to confirm full ₹650 dihadi rate.',
    disputedAmountInr: 325,
    status: 'Open',
    requiresHumanReview: true,
    createdAt: ts,
    updatedAt: ts,
  });

  try {
    await opsBatch.commit();
    // Step 4: Permanently verify & lock yesterday's 3 shifts + approve yesterday's Dihadi work record
    // obeying Firestore rules (create starts Marked/Pending, then Builder updates to Verified/Approved)
    await Promise.all([
      updateDoc(doc(db, 'attendance', lockedSkilledAttId), {
        status: 'Verified',
        locked: true,
        updatedAt: serverTimestamp(),
      }),
      updateDoc(doc(db, 'attendance', lockedCarpenterAttId), {
        status: 'Verified',
        locked: true,
        updatedAt: serverTimestamp(),
      }),
      updateDoc(doc(db, 'attendance', lockedDihadiAttId), {
        status: 'Verified',
        locked: true,
        updatedAt: serverTimestamp(),
      }),
      updateDoc(doc(db, 'workRecords', dihadiWorkRecordId), {
        builderReviewStatus: 'Approved',
        discrepancyNote: '',
        updatedAt: serverTimestamp(),
      }),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `attendance/${lockedSkilledAttId}`);
  }
}
