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
  AttendanceRecord,
  ContractorProfile,
  DisputeRecord,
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
  WorkerProfile,
  WorkProof,
  WorkRecord,
} from '../types';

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
    batch.set(doc(db, 'workers', params.uid), {
      userId: params.uid,
      createdByUid: params.uid,
      contractorId: '',
      builderId: '',
      displayName: safeName,
      trade: safeTrade,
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
}): Promise<string> {
  const id = makeDocId('wrk');
  try {
    await setDoc(doc(db, 'workers', id), {
      userId: id,
      createdByUid: params.contractorId,
      contractorId: params.contractorId,
      builderId: params.builderId,
      displayName: clamp(params.displayName, 100),
      trade: clamp(params.trade, 80),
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

// Explicit user-triggered sample site setup (<= 8 documents, strictly bound to current user)
export async function bootstrapConnectedSiteWorkspace(params: {
  uid: string;
  displayName: string;
  role: AccountRole;
}) {
  const ts = serverTimestamp();
  const projectId = makeDocId('proj');
  const assignmentId = makeDocId('asgn');
  const dateKey = getTodayDateKey();
  const attendanceId = makeDeterministicAttendanceId(assignmentId, dateKey);
  const workRecordId = makeDocId('wrkrec');
  const workerDocId = params.role === 'worker' ? params.uid : makeDocId('wrk');
  const contractorDocId = params.role === 'contractor' ? params.uid : makeDocId('ctr');
  const builderUid = params.role === 'builder' ? params.uid : params.uid;
  const contractorUid = params.role === 'contractor' ? params.uid : contractorDocId;
  const workerUid = params.role === 'worker' ? params.uid : workerDocId;

  // Create project and siteAssignment first so relational exists() & get() checks pass for attendance
  await setDoc(doc(db, 'projects', projectId), {
    builderId: builderUid,
    builderName: params.role === 'builder' ? clamp(params.displayName, 100) : 'Apex Infrastructure Group',
    name: 'CodeRED Horizon Tower — Block B',
    siteLocation: 'Whitefield East Corridor, Bengaluru',
    siteCode: 'CR-HTB-26',
    budgetInr: 45000000,
    progressPercent: 42,
    status: 'Active',
    contractorIds: [contractorUid, params.uid].filter((v, i, a) => a.indexOf(v) === i),
    workerIds: [workerUid, params.uid].filter((v, i, a) => a.indexOf(v) === i),
    createdAt: ts,
    updatedAt: ts,
  });

  await setDoc(doc(db, 'siteAssignments', assignmentId), {
    projectId,
    projectName: 'CodeRED Horizon Tower — Block B',
    builderId: builderUid,
    contractorId: params.uid,
    contractorName:
      params.role === 'contractor' ? clamp(params.displayName, 100) : 'Deshmukh Civil Works LLP',
    workerId: workerUid,
    workerName: params.role === 'worker' ? clamp(params.displayName, 100) : 'Ramesh Kumar Yadav',
    trade: 'Structural Steel & Bar Bending',
    dailyWageInr: 850,
    workerAcknowledged: true,
    status: 'Active',
    createdAt: ts,
    updatedAt: ts,
  });

  const batch = writeBatch(db);

  if (params.role !== 'worker') {
    batch.set(doc(db, 'workers', workerUid), {
      userId: workerUid,
      createdByUid: params.uid,
      contractorId: params.uid,
      builderId: params.uid,
      displayName: 'Ramesh Kumar Yadav',
      trade: 'Structural Steel & Bar Bending',
      dailyWageInr: 850,
      verificationStatus: 'Pending',
      isOpenForAssignment: false,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  if (params.role === 'builder') {
    batch.set(doc(db, 'contractors', contractorUid), {
      userId: contractorUid,
      createdByUid: params.uid,
      builderId: params.uid,
      displayName: 'Vikram Deshmukh',
      firmName: 'Deshmukh Civil Works LLP',
      specialization: 'RCC & Structural Framing',
      isOpenForAssignment: false,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  batch.set(doc(db, 'attendance', attendanceId), {
    projectId,
    projectName: 'CodeRED Horizon Tower — Block B',
    assignmentId,
    builderId: builderUid,
    contractorId: params.uid,
    workerId: workerUid,
    workerName: params.role === 'worker' ? clamp(params.displayName, 100) : 'Ramesh Kumar Yadav',
    dateKey,
    shiftType: 'Full Day',
    wageEarnedInr: 850,
    status: 'Marked',
    workerAcknowledged: params.role === 'worker',
    otpVerified: false,
    otpAttestationHash: '',
    gpsCoords: '12.9698, 77.7500',
    evidenceSource: params.role === 'worker' ? 'Worker' : 'Contractor',
    locked: false,
    recordedByUid: params.uid,
    createdAt: ts,
    updatedAt: ts,
  });

  batch.set(doc(db, 'workRecords', workRecordId), {
    projectId,
    projectName: 'CodeRED Horizon Tower — Block B',
    assignmentId,
    builderId: builderUid,
    contractorId: params.uid,
    workerId: workerUid,
    workerName: params.role === 'worker' ? clamp(params.displayName, 100) : 'Ramesh Kumar Yadav',
    taskTitle: 'Level 6 Column Rebar Tying & Stirrup Alignment',
    workSummary: 'Completed 14 structural columns along Grid C4-C10 with cover block checks.',
    dateKey,
    agreedWageInr: 850,
    builderReviewStatus: 'Pending',
    workerAcknowledged: true,
    otpVerified: false,
    discrepancyNote: '',
    createdAt: ts,
    updatedAt: ts,
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `projects/${projectId}`);
  }
}
