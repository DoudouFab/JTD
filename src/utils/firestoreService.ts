import { updateProfile as updateAuthProfile, type User } from 'firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isAdminEmail,
  isOfflineError,
  isQuotaExceededError,
  OperationType,
} from '../firebase';
import type {
  AccessStatus,
  AccessUserRecord,
  Chantier,
  ChantierJdtStatus,
  ChantierShare,
  DB,
  Journal,
  JournalStatus,
  PageSignatureRecord,
  PreauthorizedEmail,
  ShareInvite,
  StandbyPeriod,
  UserProfile,
} from '../types';
import { uid } from './storage';

// ---------------------------------------------------------------------------
// Normalization & Device Detection Helpers
// ---------------------------------------------------------------------------

export function sanitizeDocId(raw?: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 120);
  return cleaned || uid();
}

export function normalizeEmailId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '_');
}

export function detectDeviceHint(): string {
  if (typeof navigator === 'undefined') return 'Appareil web';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) {
    return /Mobile/i.test(ua) ? 'Smartphone Android' : 'Tablette Android';
  }
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'PC Windows';
  if (/Linux/i.test(ua)) return 'PC Linux';
  return 'Navigateur web';
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').slice(0, max);
}

function clampStrList(
  val: unknown,
  maxItems: number,
  maxItemLen = 500
): string[] {
  if (!Array.isArray(val)) return [];
  return val.slice(0, maxItems).map((item) => clampStr(item, maxItemLen));
}

const utf8Encoder =
  typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function measureUtf8Bytes(text: string): number {
  if (utf8Encoder) return utf8Encoder.encode(text).length;
  return text.length * 2;
}

function clampStrListUtf8(
  val: unknown,
  maxItems: number,
  maxItemLen: number,
  maxTotalBytes: number
): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  let usedBytes = 0;
  for (let i = 0; i < val.length && out.length < maxItems; i += 1) {
    const s = clampStr(val[i], maxItemLen);
    const itemBytes = measureUtf8Bytes(s) + 8;
    if (out.length > 0 && usedBytes + itemBytes > maxTotalBytes) break;
    out.push(s);
    usedBytes += itemBytes;
  }
  return out;
}

export function clampEmailList(val: unknown, maxItems = 3): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    const clean = String(item ?? '').trim().toLowerCase().slice(0, 200);
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function generateDossierPinCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  const num = 100000 + (bytes[0] % 900000);
  return String(num);
}

export function normalizeDossierPinCode(val: unknown): string {
  const digits = String(val ?? '').replace(/\D/g, '');
  return digits.length === 6 ? digits : '';
}

export function extractChantierIdFromInput(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('chantier=')) {
    try {
      const url = new URL(
        trimmed.startsWith('http') ? trimmed : `https://local.app/?${trimmed.replace(/^\?/, '')}`
      );
      const param = url.searchParams.get('chantier');
      if (param) return sanitizeDocId(param.trim());
    } catch {
      const m = /[?&]chantier=([a-zA-Z0-9_-]+)/.exec(trimmed);
      if (m?.[1]) return sanitizeDocId(m[1]);
    }
  }
  return sanitizeDocId(trimmed);
}

// ---------------------------------------------------------------------------
// Offline Cache Helpers (localStorage — 0 Firestore reads on cached reload)
// ---------------------------------------------------------------------------

const ACCESS_CACHE_PREFIX = 'jt_access_approved_v1_';
const READER_CACHE_PREFIX = 'jt_reader_approved_v1_';
const CHANTIERS_CACHE_PREFIX = 'jt_chantiers_cache_v1_';
const JOURNALS_CACHE_PREFIX = 'jt_journals_cache_v1_';

export function getCachedReaderAccess(uidKey: string): boolean {
  try {
    return localStorage.getItem(`${READER_CACHE_PREFIX}${uidKey}`) === '1';
  } catch {
    return false;
  }
}

export function setCachedReaderAccess(uidKey: string, allowed: boolean): void {
  try {
    const key = `${READER_CACHE_PREFIX}${uidKey}`;
    if (allowed) {
      localStorage.setItem(key, '1');
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function getCachedDeviceApproval(uidKey: string): AccessUserRecord | null {
  try {
    const raw = localStorage.getItem(`${ACCESS_CACHE_PREFIX}${uidKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AccessUserRecord;
    return parsed?.status === 'approved' ? parsed : null;
  } catch {
    return null;
  }
}

export function setCachedDeviceApproval(
  uidKey: string,
  record: AccessUserRecord | null
): void {
  try {
    const key = `${ACCESS_CACHE_PREFIX}${uidKey}`;
    if (!record || record.status !== 'approved') {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(record));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedChantiersBundle(userId: string): {
  chantiers: Chantier[];
  shareByChantierId: Record<string, ChantierShare>;
} | null {
  try {
    const raw = localStorage.getItem(`${CHANTIERS_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      chantiers?: Chantier[];
      shareByChantierId?: Record<string, ChantierShare>;
    };
    if (!Array.isArray(parsed.chantiers)) return null;
    return {
      chantiers: parsed.chantiers,
      shareByChantierId: parsed.shareByChantierId || {},
    };
  } catch {
    return null;
  }
}

export function setCachedChantiersBundle(
  userId: string,
  payload: {
    chantiers: Chantier[];
    shareByChantierId: Record<string, ChantierShare>;
  }
): void {
  try {
    localStorage.setItem(
      `${CHANTIERS_CACHE_PREFIX}${userId}`,
      JSON.stringify(payload)
    );
  } catch {
    // ignore
  }
}

export function getCachedJournals(chantierId: string): Journal[] | null {
  try {
    const raw = localStorage.getItem(`${JOURNALS_CACHE_PREFIX}${chantierId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Journal[];
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function setCachedJournals(chantierId: string, journals: Journal[]): void {
  try {
    localStorage.setItem(
      `${JOURNALS_CACHE_PREFIX}${chantierId}`,
      JSON.stringify(journals)
    );
  } catch {
    // ignore
  }
}

export function removeCachedJournals(chantierId: string): void {
  try {
    localStorage.removeItem(`${JOURNALS_CACHE_PREFIX}${chantierId}`);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Colleague Access Control (1 getDocFromServer read at startup for non-admin)
// ---------------------------------------------------------------------------

export type StartupAccessResult =
  | { state: 'approved'; record: AccessUserRecord; offline?: boolean }
  | { state: 'pending'; record: AccessUserRecord }
  | { state: 'revoked'; record: AccessUserRecord }
  | { state: 'needs_code'; record: null }
  | { state: 'offline_unapproved'; record: null }
  | { state: 'quota_exceeded'; record: null; errorMessage: string };

function mapAccessUserDoc(
  data: Record<string, unknown>,
  fallbackUid: string
): AccessUserRecord {
  const statusRaw = String(data.status || 'pending');
  const status: AccessStatus =
    statusRaw === 'approved' || statusRaw === 'revoked' ? statusRaw : 'pending';
  return {
    uid: String(data.uid || fallbackUid),
    email: String(data.email || ''),
    displayName: String(data.displayName || 'Utilisateur'),
    role: data.role === 'admin' ? 'admin' : 'user',
    status,
    deviceHint: String(data.deviceHint || ''),
    note: String(data.note || ''),
    activationCode: String(data.activationCode || ''),
    createdAtMs: (data.createdAt as { toMillis?: () => number })?.toMillis?.(),
    updatedAtMs: (data.updatedAt as { toMillis?: () => number })?.toMillis?.(),
  };
}

export async function checkUserAccessStartup(
  user: User
): Promise<StartupAccessResult> {
  const accessRef = doc(db, 'access_users', user.uid);
  const currentDevice = detectDeviceHint();
  const currentName =
    user.displayName?.trim() || user.email?.split('@')[0] || 'Utilisateur';
  const currentEmail = (user.email || '').trim().toLowerCase();

  try {
    const snap = await getDocFromServer(accessRef);
    if (!snap.exists()) {
      setCachedDeviceApproval(user.uid, null);
      return { state: 'needs_code', record: null };
    }

    const record = mapAccessUserDoc(snap.data(), user.uid);

    if (record.status === 'revoked') {
      setCachedDeviceApproval(user.uid, null);
      return { state: 'revoked', record };
    }

    if (record.status === 'pending') {
      setCachedDeviceApproval(user.uid, null);
      return { state: 'pending', record };
    }

    // Approved! Save offline approval in localStorage.
    // Only write to Firestore if displayName / deviceHint / email actually changed!
    const changedFields: Record<string, unknown> = {};
    if (currentName && record.displayName !== currentName) {
      changedFields.displayName = clampStr(currentName, 120);
    }
    if (currentDevice && record.deviceHint !== currentDevice) {
      changedFields.deviceHint = clampStr(currentDevice, 120);
    }
    if (currentEmail && record.email.toLowerCase() !== currentEmail) {
      changedFields.email = clampStr(currentEmail, 200);
    }

    let finalRecord = record;
    if (Object.keys(changedFields).length > 0) {
      try {
        await updateDoc(accessRef, {
          ...changedFields,
          updatedAt: serverTimestamp(),
        });
        finalRecord = {
          ...record,
          displayName: String(changedFields.displayName || record.displayName),
          deviceHint: String(changedFields.deviceHint || record.deviceHint),
          email: String(changedFields.email || record.email),
        };
      } catch {
        // Non-fatal if metadata sync fails
      }
    }

    setCachedDeviceApproval(user.uid, finalRecord);
    return { state: 'approved', record: finalRecord };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      const cached = getCachedDeviceApproval(user.uid);
      if (cached) {
        return { state: 'approved', record: cached, offline: true };
      }
      return {
        state: 'quota_exceeded',
        record: null,
        errorMessage:
          'Quota gratuit quotidien Firestore dépassé. Il se réinitialisera automatiquement demain.',
      };
    }

    if (isOfflineError(err) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      const cached = getCachedDeviceApproval(user.uid);
      if (cached) {
        return { state: 'approved', record: cached, offline: true };
      }
      return { state: 'offline_unapproved', record: null };
    }

    // Fallback offline check for unexpected transient error when device was already approved
    const cached = getCachedDeviceApproval(user.uid);
    if (cached && typeof navigator !== 'undefined' && !navigator.onLine) {
      return { state: 'approved', record: cached, offline: true };
    }
    throw err;
  }
}

export async function checkDossierReaderStartup(
  user: User,
  targetChantierId?: string | null
): Promise<boolean> {
  const emailLower = (user.email || '').trim().toLowerCase();
  if (!emailLower && !targetChantierId) return false;

  try {
    const checks: Array<Promise<boolean>> = [
      ...(emailLower
        ? [
            getDocsFromServer(
              query(
                collection(db, 'chantiers'),
                where('readerEmails', 'array-contains', emailLower)
              )
            )
              .then((snap) => !snap.empty)
              .catch(() => false),
            getDocsFromServer(
              query(
                collection(db, 'chantiers'),
                where('delegateEmails', 'array-contains', emailLower)
              )
            )
              .then((snap) => !snap.empty)
              .catch(() => false),
          ]
        : []),
      getDocsFromServer(
        query(
          collection(db, 'chantierShares'),
          where('readerUid', '==', user.uid)
        )
      )
        .then((snap) => {
          const now = Date.now();
          return snap.docs.some((d) => {
            const raw = d.data();
            const exp = raw.expiresAt?.toMillis?.() ?? 0;
            return raw.revoked === false && exp > now;
          });
        })
        .catch(() => false),
    ];

    if (targetChantierId) {
      const cleanId = sanitizeDocId(targetChantierId);
      checks.push(
        getDocFromServer(doc(db, 'chantierShares', `${cleanId}_${user.uid}`))
          .then((snap) => {
            if (!snap.exists()) return false;
            const raw = snap.data();
            const exp = raw.expiresAt?.toMillis?.() ?? 0;
            return raw.revoked === false && exp > Date.now();
          })
          .catch(() => false),
        getDocFromServer(doc(db, 'chantiers', cleanId))
          .then((snap) => {
            if (!snap.exists()) return false;
            const data = snap.data();
            const emails = clampEmailList(data.readerEmails, 3);
            const delegateEmails = clampEmailList(data.delegateEmails, 3);
            const readerIds = Array.isArray(data.readerIds)
              ? data.readerIds.map(String)
              : [];
            return (
              (Boolean(emailLower) &&
                (emails.includes(emailLower) ||
                  delegateEmails.includes(emailLower))) ||
              readerIds.includes(user.uid)
            );
          })
          .catch(() => false)
      );
    }

    const results = await Promise.all(checks);
    const hasAccess = results.some(Boolean);
    setCachedReaderAccess(user.uid, hasAccess);
    return hasAccess;
  } catch {
    return getCachedReaderAccess(user.uid);
  }
}

export async function activateWithPersonalCode(
  user: User,
  rawCode: string
): Promise<AccessUserRecord> {
  const code = rawCode.trim();
  if (code.length < 3 || code.length > 32) {
    throw new Error(
      'Le code personnel doit contenir entre 3 et 32 caractères.'
    );
  }
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    throw new Error('Adresse e-mail introuvable sur ce compte.');
  }

  const emailId = normalizeEmailId(email);
  const preauthRef = doc(db, 'preauthorized_emails', emailId);

  let preauthNote = '';
  try {
    const preSnap = await getDocFromServer(preauthRef);
    if (!preSnap.exists()) {
      throw new Error(
        `Aucun code personnel n'est configuré pour ${email}. Demandez l'accès ci-dessous ou contactez l'administrateur.`
      );
    }
    const preData = preSnap.data();
    const expectedCode = String(preData.accessCode || '').trim();
    if (expectedCode.toLowerCase() !== code.toLowerCase()) {
      throw new Error('Code personnel incorrect pour cette adresse e-mail.');
    }
    preauthNote = String(preData.note || '');
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Firestore Error')) {
      if (isQuotaExceededError(err)) {
        throw new Error(
          'Quota gratuit quotidien Firestore dépassé. Le quota se réinitialisera demain.'
        );
      }
      if (isOfflineError(err)) {
        throw new Error(
          'Connexion Internet requise pour valider votre code personnel.'
        );
      }
      throw err;
    }
    throw err;
  }

  const displayName = clampStr(
    user.displayName?.trim() || email.split('@')[0] || 'Utilisateur',
    120
  );
  const deviceHint = clampStr(detectDeviceHint(), 120);
  const accessRef = doc(db, 'access_users', user.uid);

  try {
    const existingSnap = await getDocFromServer(accessRef);
    if (!existingSnap.exists()) {
      await setDoc(accessRef, {
        uid: user.uid,
        email: clampStr(email, 200),
        displayName,
        role: 'user',
        status: 'approved',
        deviceHint,
        note: clampStr(preauthNote, 250),
        activationCode: clampStr(code, 32),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existingSnap.data();
      if (existingData.status === 'revoked') {
        throw new Error("Votre accès sur cet appareil a été révoqué par l'administrateur.");
      }
      await updateDoc(accessRef, {
        status: 'approved',
        activationCode: clampStr(code, 32),
        displayName,
        deviceHint,
        note: clampStr(preauthNote, 250),
        email: clampStr(email, 200),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("révoqué par l'administrateur")
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `access_users/${user.uid}`);
  }

  const approvedRecord: AccessUserRecord = {
    uid: user.uid,
    email,
    displayName,
    role: 'user',
    status: 'approved',
    deviceHint,
    note: preauthNote,
    activationCode: code,
  };
  setCachedDeviceApproval(user.uid, approvedRecord);
  return approvedRecord;
}

export async function requestAccessWithoutCode(
  user: User
): Promise<AccessUserRecord> {
  const email = clampStr((user.email || '').trim().toLowerCase(), 200);
  const displayName = clampStr(
    user.displayName?.trim() || email.split('@')[0] || 'Utilisateur',
    120
  );
  const deviceHint = clampStr(detectDeviceHint(), 120);
  const accessRef = doc(db, 'access_users', user.uid);

  try {
    const existingSnap = await getDocFromServer(accessRef);
    if (!existingSnap.exists()) {
      await setDoc(accessRef, {
        uid: user.uid,
        email,
        displayName,
        role: 'user',
        status: 'pending',
        deviceHint,
        note: '',
        activationCode: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `access_users/${user.uid}`);
  }

  return {
    uid: user.uid,
    email,
    displayName,
    role: 'user',
    status: 'pending',
    deviceHint,
    note: '',
    activationCode: '',
  };
}

// ---------------------------------------------------------------------------
// Admin-Only On-Demand Access Management (0 reads until "Accès" tab opened)
// ---------------------------------------------------------------------------

export async function fetchAdminAccessData(): Promise<{
  preauthorized: PreauthorizedEmail[];
  accessUsers: AccessUserRecord[];
}> {
  try {
    const [preSnap, usersSnap] = await Promise.all([
      getDocsFromServer(collection(db, 'preauthorized_emails')),
      getDocsFromServer(collection(db, 'access_users')),
    ]);

    const preauthorized: PreauthorizedEmail[] = preSnap.docs
      .map((d) => {
        const raw = d.data();
        return {
          id: String(raw.id || d.id),
          email: String(raw.email || ''),
          accessCode: String(raw.accessCode || ''),
          note: String(raw.note || ''),
          createdBy: String(raw.createdBy || ''),
          createdAtMs: raw.createdAt?.toMillis?.(),
        };
      })
      .sort((a, b) => a.email.localeCompare(b.email));

    const accessUsers: AccessUserRecord[] = usersSnap.docs
      .map((d) => mapAccessUserDoc(d.data(), d.id))
      .sort((a, b) => a.email.localeCompare(b.email));

    return { preauthorized, accessUsers };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'preauthorized_emails');
  }
}

export async function savePreauthorizedEmailAdmin(params: {
  email: string;
  accessCode: string;
  note: string;
  adminEmail: string;
  existingAccessUsers: AccessUserRecord[];
}): Promise<PreauthorizedEmail> {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanCode = params.accessCode.trim();
  const cleanNote = params.note.trim();

  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Adresse e-mail invalide.');
  }
  if (cleanCode.length < 3 || cleanCode.length > 32) {
    throw new Error(
      'Le code personnel doit comporter entre 3 et 32 caractères.'
    );
  }

  const emailId = normalizeEmailId(cleanEmail);
  const preRef = doc(db, 'preauthorized_emails', emailId);

  try {
    const existingPre = await getDocFromServer(preRef);
    if (!existingPre.exists()) {
      await setDoc(preRef, {
        id: emailId,
        email: clampStr(cleanEmail, 200),
        accessCode: clampStr(cleanCode, 32),
        note: clampStr(cleanNote, 250),
        createdBy: clampStr(params.adminEmail, 200),
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(preRef, {
        accessCode: clampStr(cleanCode, 32),
        note: clampStr(cleanNote, 250),
      });
    }

    // Automatically promote matching pending/revoked access_users records to approved
    const matchingDevices = params.existingAccessUsers.filter(
      (u) =>
        u.email.trim().toLowerCase() === cleanEmail &&
        (u.status === 'pending' || u.status === 'revoked')
    );
    for (const dev of matchingDevices) {
      await updateDoc(doc(db, 'access_users', dev.uid), {
        status: 'approved',
        activationCode: clampStr(cleanCode, 32),
        note: clampStr(cleanNote || dev.note, 250),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      id: emailId,
      email: cleanEmail,
      accessCode: cleanCode,
      note: cleanNote,
      createdBy: params.adminEmail,
    };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `preauthorized_emails/${emailId}`
    );
  }
}

export async function deletePreauthorizedAndDevicesAdmin(
  emailId: string,
  email: string,
  existingAccessUsers: AccessUserRecord[]
): Promise<string[]> {
  const cleanEmail = email.trim().toLowerCase();
  const removedUids: string[] = [];
  try {
    await deleteDoc(doc(db, 'preauthorized_emails', emailId));
    const matching = existingAccessUsers.filter(
      (u) => u.email.trim().toLowerCase() === cleanEmail
    );
    for (const dev of matching) {
      await deleteDoc(doc(db, 'access_users', dev.uid));
      removedUids.push(dev.uid);
    }
    return removedUids;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `preauthorized_emails/${emailId}`
    );
  }
}

export async function updateAccessUserStatusAdmin(
  userId: string,
  status: AccessStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'access_users', userId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `access_users/${userId}`);
  }
}

export async function deleteAccessUserAdmin(userId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'access_users', userId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `access_users/${userId}`);
  }
}

// ---------------------------------------------------------------------------
// User Preferences Profile (loaded on demand in Compte, or local default)
// ---------------------------------------------------------------------------

export function buildLocalDefaultProfile(user: User): UserProfile {
  const isSoleAdmin = isAdminEmail(user.email);
  return {
    uid: user.uid,
    displayName:
      user.displayName?.trim() ||
      (isSoleAdmin ? 'Fabien Pirquin' : user.email?.split('@')[0]) ||
      'Utilisateur INASEP',
    email: user.email || undefined,
    role: isSoleAdmin ? 'admin' : 'user',
    active: true,
    defaultPrepose: isSoleAdmin ? 'F. Pirquin' : '',
    defaultHoraireDebut: '07:30',
    defaultHoraireFin: '16:30',
  };
}

export async function fetchUserPreferencesOnce(user: User): Promise<UserProfile> {
  const fallback = buildLocalDefaultProfile(user);
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (!snap.exists()) return fallback;
    const data = snap.data();
    return {
      ...fallback,
      displayName: String(data.displayName || fallback.displayName),
      defaultPrepose: String(data.defaultPrepose ?? fallback.defaultPrepose),
      defaultHoraireDebut: String(data.defaultHoraireDebut ?? '07:30'),
      defaultHoraireFin: String(data.defaultHoraireFin ?? '16:30'),
    };
  } catch {
    return fallback;
  }
}

export async function updateUserPreferences(
  userId: string,
  patch: {
    displayName: string;
    defaultPrepose: string;
    defaultHoraireDebut: string;
    defaultHoraireFin: string;
  }
): Promise<void> {
  const userRef = doc(db, 'users', userId);
  const currentUser = auth.currentUser;
  const isSoleAdmin = isAdminEmail(currentUser?.email);
  try {
    if (currentUser && currentUser.uid === userId) {
      await updateAuthProfile(currentUser, {
        displayName: clampStr(patch.displayName.trim(), 120),
      });
    }
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: userId,
        displayName: clampStr(patch.displayName.trim() || 'Utilisateur', 120),
        role: isSoleAdmin ? 'admin' : 'user',
        active: true,
        defaultPrepose: clampStr(patch.defaultPrepose.trim(), 150),
        defaultHoraireDebut: clampStr(patch.defaultHoraireDebut || '07:30', 20),
        defaultHoraireFin: clampStr(patch.defaultHoraireFin || '16:30', 20),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName: clampStr(patch.displayName.trim() || 'Utilisateur', 120),
        defaultPrepose: clampStr(patch.defaultPrepose.trim(), 150),
        defaultHoraireDebut: clampStr(patch.defaultHoraireDebut || '07:30', 20),
        defaultHoraireFin: clampStr(patch.defaultHoraireFin || '16:30', 20),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${userId}`);
  }
}

// ---------------------------------------------------------------------------
// Chantiers & Journaux (One-Shot Fetches + Local Offline Cache, NO onSnapshot)
// ---------------------------------------------------------------------------

function normalizeChantierJdtStatus(val: unknown): ChantierJdtStatus {
  if (val === 'standby' || val === 'archived') return val;
  return 'active';
}

function sanitizeStandbyPeriods(val: unknown): StandbyPeriod[] {
  if (!Array.isArray(val)) return [];
  return val
    .slice(0, 50)
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: sanitizeDocId(String(item.id || uid())),
      kind: (item.kind === 'jc' ? 'jc' : 'standby') as 'standby' | 'jc',
      startDate: clampStr(item.startDate, 20),
      endDate: clampStr(item.endDate, 20),
      resumeDate: clampStr(item.resumeDate, 20),
      note: clampStr(item.note || '', 200),
    }))
    .filter((p) => Boolean(p.startDate && p.endDate));
}

function sanitizeChantierPayload(
  ch: Chantier,
  ownerId: string,
  ownerName: string,
  isCreate: boolean,
  existingCreatedAt?: unknown
) {
  const readerIds = clampStrList(ch.readerIds || [], 25, 128).filter((id) =>
    /^[a-zA-Z0-9_-]+$/.test(id)
  );
  const readerEmails = clampEmailList(ch.readerEmails || [], 3);
  const delegateEmails = clampEmailList(ch.delegateEmails || [], 3);
  const delegateName = clampStr(ch.delegateName || '', 150);
  const normalizedPin = normalizeDossierPinCode(ch.readerAccessCode);
  const readerAccessCode =
    normalizedPin ||
    (readerEmails.length > 0 || delegateEmails.length > 0
      ? generateDossierPinCode()
      : '');
  const pseudo = clampStr(ch.pseudo || '', 80);
  const dateDebut = clampStr(ch.dateDebut || '', 20);
  const jdtStatus = normalizeChantierJdtStatus(ch.jdtStatus);
  const standbySince = clampStr(ch.standbySince || '', 20);
  const closedAt = clampStr(ch.closedAt || '', 20);
  const standbyPeriods = sanitizeStandbyPeriods(ch.standbyPeriods);

  return {
    id: sanitizeDocId(ch.id),
    ownerId,
    ownerName: clampStr(ownerName, 120),
    visibility: 'private' as const,
    readerIds,
    readerEmails,
    delegateEmails,
    delegateName,
    readerAccessCode,
    journalIds: Array.from(
      new Set(
        clampStrList(
          (ch as Chantier & { journalIds?: string[] }).journalIds || [],
          1000,
          128
        ).filter((jid) => isValidFirestoreIdValue(jid))
      )
    ),
    pseudo,
    numero: clampStr(ch.numero, 100),
    projet: clampStr(ch.projet, 250),
    entrepriseNom: clampStr(ch.entrepriseNom, 200),
    entrepriseAdresse: clampStr(ch.entrepriseAdresse, 500),
    references: clampStr(ch.references, 150),
    adresseChantier: clampStr(ch.adresseChantier, 500),
    horaireDebut: clampStr(ch.horaireDebut || '07:30', 20),
    horaireFin: clampStr(ch.horaireFin || '16:30', 20),
    preposeSurveillance: clampStr(ch.preposeSurveillance, 150),
    postes: clampStrListUtf8(ch.postes, 1950, 340, 560_000),
    dateDebut,
    jdtStatus,
    standbySince,
    closedAt,
    standbyPeriods,
    createdAt: isCreate
      ? serverTimestamp()
      : existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeJournalPayload(
  j: Journal,
  chantier: Chantier,
  authorId: string,
  authorName: string,
  isCreate: boolean,
  existingCreatedAt?: unknown
) {
  const ouvriers = (Array.isArray(j.ouvriers) ? j.ouvriers : [])
    .slice(0, 100)
    .map((o) => ({
      firme: clampStr(o?.firme, 150),
      metier: clampStr(o?.metier, 150),
      nbre: Math.max(0, Math.min(9999, Number(o?.nbre) || 0)),
    }));

  const chantierReaderIds = clampStrList(
    chantier.readerIds || [],
    25,
    128
  ).filter((id) => /^[a-zA-Z0-9_-]+$/.test(id));
  const chantierReaderEmails = clampEmailList(chantier.readerEmails || [], 3);
  const chantierDelegateEmails = clampEmailList(
    chantier.delegateEmails || [],
    3
  );

  const status: JournalStatus =
    j.status === 'completed' ? 'completed' : 'in_progress';
  const specialType: 'standby' | 'jc' | 'jf' | 'intemperie' | '' =
    j.specialType === 'standby' ||
    j.specialType === 'jc' ||
    j.specialType === 'jf' ||
    j.specialType === 'intemperie'
      ? j.specialType
      : '';

  const safeAuthorId = isValidFirestoreIdValue(authorId)
    ? authorId
    : auth.currentUser?.uid || uid();
  const safeOwnerId = isValidFirestoreIdValue(chantier.ownerId)
    ? chantier.ownerId
    : safeAuthorId;

  return {
    id: sanitizeDocId(j.id),
    chantierId: sanitizeDocId(chantier.id),
    chantierOwnerId: safeOwnerId,
    chantierReaderIds,
    chantierReaderEmails,
    chantierDelegateEmails,
    preposeSurveillance: clampStr(j.preposeSurveillance || '', 150),
    authorId: safeAuthorId,
    authorName: clampStr(authorName, 120) || 'Utilisateur',
    status,
    specialType,
    periodStart: clampStr(j.periodStart || '', 20),
    periodEnd: clampStr(j.periodEnd || '', 20),
    journalNum: Math.max(1, Math.min(99999, Number(j.journalNum) || 1)),
    date: clampStr(j.date, 20),
    horaireDebut: clampStr(j.horaireDebut, 20),
    horaireFin: clampStr(j.horaireFin, 20),
    tempMatin: clampStr(j.tempMatin, 20),
    tempApresMidi: clampStr(j.tempApresMidi, 20),
    etatAtmo: clampStrList(j.etatAtmo, 20, 160),
    ouvriers,
    travaux: clampStrList(j.travaux, 200, 600),
    materiel: clampStrList(j.materiel, 200, 400),
    materiaux: clampStrList(j.materiaux, 200, 400),
    essais: clampStrList(j.essais, 200, 400),
    evenements: clampStrList(j.evenements, 200, 500),
    decisions: clampStrList(j.decisions, 200, 500),
    visites: clampStrList(j.visites, 200, 400),
    sigEntrepreneur: clampStr(j.sigEntrepreneur, 150),
    signatureControleur: isCreate ? null : (j.signatureControleur ?? null),
    signatureLecteur: isCreate ? null : (j.signatureLecteur ?? null),
    createdAt: isCreate
      ? serverTimestamp()
      : existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function fetchChantiersAndSharesOnce(
  userId: string,
  userEmail?: string | null
): Promise<{
  chantiers: Chantier[];
  shareByChantierId: Record<string, ChantierShare>;
  fromCache?: boolean;
}> {
  const emailLower = (userEmail || '').trim().toLowerCase();

  try {
    const [ownedSnap, sharesSnap, emailSnap, delegateSnap] = await Promise.all([
      getDocsFromServer(
        query(collection(db, 'chantiers'), where('ownerId', '==', userId))
      ),
      getDocsFromServer(
        query(
          collection(db, 'chantierShares'),
          where('readerUid', '==', userId)
        )
      ).catch(() => null),
      emailLower
        ? getDocsFromServer(
            query(
              collection(db, 'chantiers'),
              where('readerEmails', 'array-contains', emailLower)
            )
          ).catch(() => null)
        : Promise.resolve(null),
      emailLower
        ? getDocsFromServer(
            query(
              collection(db, 'chantiers'),
              where('delegateEmails', 'array-contains', emailLower)
            )
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    const merged = new Map<string, Chantier>();
    ownedSnap.docs.forEach((d) => merged.set(d.id, d.data() as Chantier));
    if (emailSnap) {
      emailSnap.docs.forEach((d) => merged.set(d.id, d.data() as Chantier));
    }
    if (delegateSnap) {
      delegateSnap.docs.forEach((d) => merged.set(d.id, d.data() as Chantier));
    }

    const now = Date.now();
    const shareByChantierId: Record<string, ChantierShare> = {};
    const activeSharedIds: string[] = [];

    if (sharesSnap) {
      sharesSnap.docs.forEach((d) => {
        const raw = d.data();
        const expiresAtMs = raw.expiresAt?.toMillis?.() ?? 0;
        if (raw.revoked === false && expiresAtMs > now) {
          const share: ChantierShare = {
            id: String(raw.id || d.id),
            chantierId: String(raw.chantierId),
            chantierOwnerId: String(raw.chantierOwnerId),
            inviteCode: String(raw.inviteCode),
            readerUid: String(raw.readerUid),
            readerName: String(raw.readerName || ''),
            label: String(raw.label || ''),
            revoked: false,
            expiresAtMs,
          };
          shareByChantierId[share.chantierId] = share;
          if (!merged.has(share.chantierId)) {
            activeSharedIds.push(share.chantierId);
          }
        }
      });
    }

    if (activeSharedIds.length > 0) {
      await Promise.all(
        activeSharedIds.map(async (cId) => {
          try {
            const chSnap = await getDocFromServer(doc(db, 'chantiers', cId));
            if (chSnap.exists()) {
              merged.set(cId, chSnap.data() as Chantier);
            }
          } catch {
            // ignore expired or inaccessible individual shares
          }
        })
      );
    }

    const chantiers = Array.from(merged.values()).sort((a, b) =>
      (a.numero || a.projet || '').localeCompare(b.numero || b.projet || '')
    );

    const bundle = { chantiers, shareByChantierId };
    setCachedChantiersBundle(userId, bundle);
    return bundle;
  } catch (error) {
    if (isOfflineError(error) || isQuotaExceededError(error)) {
      const cached = getCachedChantiersBundle(userId);
      if (cached) {
        return { ...cached, fromCache: true };
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'chantiers');
  }
}

export async function fetchChantierJournauxOnce(
  chantier: Chantier,
  userId: string,
  userEmail?: string | null
): Promise<Journal[]> {
  const col = collection(db, 'chantiers', chantier.id, 'journaux');
  const emailLower = (userEmail || '').trim().toLowerCase();
  const isEmailReader =
    Boolean(emailLower) &&
    clampEmailList(chantier.readerEmails || [], 3).includes(emailLower);
  const isDelegate =
    Boolean(emailLower) &&
    clampEmailList(chantier.delegateEmails || [], 3).includes(emailLower);

  try {
    const docMap = new Map<string, Record<string, unknown>>();

    const canQueryAsOwner =
      chantier.ownerId === userId ||
      (isAdminEmail(auth.currentUser?.email) &&
        isValidFirestoreIdValue(chantier.ownerId));
    if (canQueryAsOwner) {
      const snap = await getDocsFromServer(
        query(col, where('chantierOwnerId', '==', chantier.ownerId || userId))
      );
      snap.docs.forEach((d) => docMap.set(d.id, d.data()));
    } else {
      const queries: Array<Promise<void>> = [];
      if (isDelegate) {
        queries.push(
          getDocsFromServer(
            query(
              col,
              where('chantierDelegateEmails', 'array-contains', emailLower)
            )
          ).then((snap) => {
            snap.docs.forEach((d) => docMap.set(d.id, d.data()));
          })
        );
      }
      if (isEmailReader) {
        queries.push(
          getDocsFromServer(
            query(col, where('chantierReaderEmails', 'array-contains', emailLower))
          ).then((snap) => {
            snap.docs.forEach((d) => docMap.set(d.id, d.data()));
          })
        );
      }
      if (
        (!isEmailReader && !isDelegate) ||
        (chantier.readerIds || []).includes(userId)
      ) {
        queries.push(
          getDocsFromServer(
            query(col, where('chantierReaderIds', 'array-contains', userId))
          )
            .then((snap) => {
              snap.docs.forEach((d) => docMap.set(d.id, d.data()));
            })
            .catch((err) => {
              if (!isEmailReader && !isDelegate) throw err;
            })
        );
      }
      if (queries.length > 0) {
        await Promise.all(queries);
      }
    }

    const list = Array.from(docMap.values())
      .map((rawData) => {
        const raw = rawData as unknown as Journal;
        return {
          ...raw,
          status:
            raw.status === 'completed'
              ? ('completed' as const)
              : ('in_progress' as const),
          signatureControleur: raw.signatureControleur ?? null,
          signatureLecteur: raw.signatureLecteur ?? null,
        };
      })
      .sort(
        (a, b) =>
          (a.date || '').localeCompare(b.date || '') ||
          a.journalNum - b.journalNum
      );
    setCachedJournals(chantier.id, list);
    return list;
  } catch (error) {
    if (isOfflineError(error) || isQuotaExceededError(error)) {
      const cached = getCachedJournals(chantier.id);
      if (cached) return cached;
    }
    handleFirestoreError(
      error,
      OperationType.LIST,
      `chantiers/${chantier.id}/journaux`
    );
  }
}

async function syncDossierAccessGrant(
  chantier: Chantier,
  user: User,
  ownerName: string,
  readerAccessCode: string
): Promise<void> {
  const cId = sanitizeDocId(chantier.id);
  try {
    const existingSnap = await getDocs(
      query(collection(db, 'dossier_access'), where('ownerId', '==', user.uid))
    );
    const chantierDocs = existingSnap.docs.filter(
      (d) => d.data().chantierId === cId
    );
    for (const d of chantierDocs) {
      if (d.data().code !== readerAccessCode && d.data().active === true) {
        await updateDoc(d.ref, {
          active: false,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }

    if (!readerAccessCode) return;

    const accessId = `${cId}_${readerAccessCode}`;
    const ref = doc(db, 'dossier_access', accessId);
    const expiresDate = new Date();
    expiresDate.setMonth(expiresDate.getMonth() + 36);
    const expiresTs = Timestamp.fromDate(expiresDate);

    const matchExisting = chantierDocs.find((d) => d.id === accessId);
    if (!matchExisting) {
      await setDoc(ref, {
        id: accessId,
        code: readerAccessCode,
        chantierId: cId,
        chantierNumero: clampStr(chantier.numero, 100),
        chantierProjet: clampStr(chantier.projet, 250),
        ownerId: user.uid,
        ownerName: clampStr(ownerName, 120),
        active: true,
        expiresAt: expiresTs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        active: true,
        expiresAt: expiresTs,
        chantierNumero: clampStr(chantier.numero, 100),
        chantierProjet: clampStr(chantier.projet, 250),
        ownerName: clampStr(ownerName, 120),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-fatal if offline or transient error
  }
}

const ALLOWED_CHANTIER_KEYS = new Set([
  'id',
  'ownerId',
  'ownerName',
  'visibility',
  'readerIds',
  'readerEmails',
  'readerAccessCode',
  'delegateEmails',
  'delegateName',
  'pseudo',
  'numero',
  'projet',
  'entrepriseNom',
  'entrepriseAdresse',
  'references',
  'adresseChantier',
  'horaireDebut',
  'horaireFin',
  'preposeSurveillance',
  'postes',
  'journalIds',
  'dateDebut',
  'jdtStatus',
  'standbySince',
  'closedAt',
  'standbyPeriods',
  'createdAt',
  'updatedAt',
]);

async function getDocPreferServer(ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromServer(ref);
  } catch (err) {
    if (isOfflineError(err)) {
      return await getDoc(ref);
    }
    throw err;
  }
}

function serverChantierNeedsSchemaCleanup(
  raw: Record<string, unknown>,
  cId: string
): boolean {
  if (Object.keys(raw).some((k) => !ALLOWED_CHANTIER_KEYS.has(k))) return true;
  if (raw.id !== cId) return true;
  if (!isValidFirestoreIdValue(raw.ownerId)) return true;
  if (typeof raw.ownerName !== 'string' || raw.ownerName.length > 120) return true;
  if (raw.visibility !== 'private') return true;
  if (!isBoundedStringArray(raw.readerIds, 25)) return true;
  if (raw.readerEmails !== undefined && !isBoundedStringArray(raw.readerEmails, 3)) return true;
  if (
    raw.readerAccessCode !== undefined &&
    (typeof raw.readerAccessCode !== 'string' ||
      raw.readerAccessCode.length > 16 ||
      !/^$|^[0-9]{6}$/.test(raw.readerAccessCode))
  ) {
    return true;
  }
  if (raw.delegateEmails !== undefined && !isBoundedStringArray(raw.delegateEmails, 3)) return true;
  if (
    raw.delegateName !== undefined &&
    (typeof raw.delegateName !== 'string' || raw.delegateName.length > 150)
  ) {
    return true;
  }
  if (
    raw.pseudo !== undefined &&
    (typeof raw.pseudo !== 'string' || raw.pseudo.length > 80)
  ) {
    return true;
  }
  if (raw.journalIds !== undefined && !isBoundedStringArray(raw.journalIds, 1000)) return true;
  if (
    raw.dateDebut !== undefined &&
    (typeof raw.dateDebut !== 'string' || raw.dateDebut.length > 20)
  ) {
    return true;
  }
  if (
    raw.jdtStatus !== undefined &&
    raw.jdtStatus !== 'active' &&
    raw.jdtStatus !== 'standby' &&
    raw.jdtStatus !== 'archived'
  ) {
    return true;
  }
  if (
    raw.standbySince !== undefined &&
    (typeof raw.standbySince !== 'string' || raw.standbySince.length > 20)
  ) {
    return true;
  }
  if (
    raw.closedAt !== undefined &&
    (typeof raw.closedAt !== 'string' || raw.closedAt.length > 20)
  ) {
    return true;
  }
  if (
    raw.standbyPeriods !== undefined &&
    (!Array.isArray(raw.standbyPeriods) ||
      raw.standbyPeriods.length > 50 ||
      raw.standbyPeriods.some((item) => !item || typeof item !== 'object'))
  ) {
    return true;
  }
  if (typeof raw.numero !== 'string' || raw.numero.length > 100) return true;
  if (typeof raw.projet !== 'string' || raw.projet.length > 250) return true;
  if (typeof raw.entrepriseNom !== 'string' || raw.entrepriseNom.length > 200) return true;
  if (typeof raw.entrepriseAdresse !== 'string' || raw.entrepriseAdresse.length > 500) return true;
  if (typeof raw.references !== 'string' || raw.references.length > 150) return true;
  if (typeof raw.adresseChantier !== 'string' || raw.adresseChantier.length > 500) return true;
  if (typeof raw.horaireDebut !== 'string' || raw.horaireDebut.length > 20) return true;
  if (typeof raw.horaireFin !== 'string' || raw.horaireFin.length > 20) return true;
  if (typeof raw.preposeSurveillance !== 'string' || raw.preposeSurveillance.length > 150) {
    return true;
  }
  if (!isBoundedStringArray(raw.postes, 2000)) return true;
  if (!isFirestoreTimestamp(raw.createdAt)) return true;
  if (!isFirestoreTimestamp(raw.updatedAt)) return true;
  return false;
}

export async function saveChantierCloud(
  chantier: Chantier,
  user: User
): Promise<Chantier> {
  const id = sanitizeDocId(chantier.id);
  const ref = doc(db, 'chantiers', id);
  const ownerName =
    chantier.ownerName ||
    user.displayName ||
    user.email?.split('@')[0] ||
    'Utilisateur';
  const readerEmails = clampEmailList(chantier.readerEmails || [], 3);
  const delegateEmails = clampEmailList(chantier.delegateEmails || [], 3);
  const delegateName = clampStr(chantier.delegateName || '', 150);
  const normalizedPin = normalizeDossierPinCode(chantier.readerAccessCode);
  const readerAccessCode =
    normalizedPin ||
    (readerEmails.length > 0 || delegateEmails.length > 0
      ? generateDossierPinCode()
      : '');

  let diagInfo: Record<string, unknown> = {
    cId: id,
    uid: user.uid,
    email: user.email || '',
    emailVerified: user.emailVerified,
    hadOwnerId: Boolean(chantier.ownerId),
    chantierOwnerId: chantier.ownerId || '',
    stage: 'init',
  };

  try {
    const pseudo = clampStr(chantier.pseudo || '', 80);
    const dateDebut = clampStr(chantier.dateDebut || '', 20);
    const jdtStatus = normalizeChantierJdtStatus(chantier.jdtStatus);
    const standbySince = clampStr(chantier.standbySince || '', 20);
    const closedAt = clampStr(chantier.closedAt || '', 20);
    const standbyPeriods = sanitizeStandbyPeriods(chantier.standbyPeriods);
    const safePostes = clampStrListUtf8(chantier.postes, 1950, 340, 560_000);
    const postesBytes = safePostes.reduce(
      (sum, item) => sum + measureUtf8Bytes(item) + 8,
      0
    );

    diagInfo = {
      ...diagInfo,
      postesLen: safePostes.length,
      postesBytes,
      standbyLen: standbyPeriods.length,
      readerEmailsLen: readerEmails.length,
      delegateEmailsLen: delegateEmails.length,
      readerAccessCodeOk: /^$|^[0-9]{6}$/.test(readerAccessCode),
    };

    const writeFullSanitizedChantier = async (
      rawServer: Record<string, unknown> | null
    ): Promise<Chantier> => {
      const validCreatedAt =
        rawServer && isFirestoreTimestamp(rawServer.createdAt)
          ? rawServer.createdAt
          : undefined;
      const serverOwnerId =
        rawServer && isValidFirestoreIdValue(rawServer.ownerId)
          ? rawServer.ownerId
          : user.uid;
      const serverReaderIds =
        rawServer && Array.isArray(rawServer.readerIds)
          ? rawServer.readerIds.map(String)
          : chantier.readerIds || [];
      const serverJournalIds =
        rawServer && Array.isArray(rawServer.journalIds)
          ? rawServer.journalIds.map(String)
          : (chantier as Chantier & { journalIds?: string[] }).journalIds || [];
      const cleanPayload = sanitizeChantierPayload(
        {
          ...chantier,
          id,
          postes: safePostes,
          readerIds: serverReaderIds,
          readerEmails,
          delegateEmails,
          delegateName,
          readerAccessCode,
          pseudo,
          dateDebut,
          jdtStatus,
          standbySince,
          closedAt,
          standbyPeriods,
          journalIds: serverJournalIds,
        } as Chantier,
        serverOwnerId,
        ownerName,
        !validCreatedAt,
        validCreatedAt
      );
      const keys = Object.keys(cleanPayload);
      const badKeys = keys.filter((k) => !ALLOWED_CHANTIER_KEYS.has(k));
      diagInfo = {
        ...diagInfo,
        mode: validCreatedAt ? 'update' : 'create',
        stage: 'write_full_sanitized',
        chantierOwnerId: cleanPayload.ownerId,
        hasValidCreatedAt: Boolean(validCreatedAt),
        keysCount: keys.length,
        badKeysCount: badKeys.length,
      };
      await setDoc(ref, cleanPayload);
      const savedCleaned: Chantier = {
        ...chantier,
        id,
        ownerId: serverOwnerId,
        ownerName,
        visibility: 'private',
        readerIds: cleanPayload.readerIds,
        readerEmails,
        delegateEmails,
        delegateName,
        readerAccessCode,
        pseudo,
        postes: safePostes,
        dateDebut,
        jdtStatus,
        standbySince,
        closedAt,
        standbyPeriods,
      };
      await syncDossierAccessGrant(savedCleaned, user, ownerName, readerAccessCode);
      return savedCleaned;
    };

    let existingSnap: Awaited<ReturnType<typeof getDocPreferServer>> | null = null;
    if (chantier.ownerId) {
      diagInfo = { ...diagInfo, stage: 'get_existing' };
      try {
        existingSnap = await getDocPreferServer(ref);
      } catch (snapErr) {
        if (!isOfflineError(snapErr)) {
          existingSnap = await getDoc(ref).catch(() => null);
        }
      }
    }

    if (!chantier.ownerId || (existingSnap && !existingSnap.exists())) {
      const payload = sanitizeChantierPayload(
        {
          ...chantier,
          id,
          postes: safePostes,
          readerEmails,
          delegateEmails,
          delegateName,
          readerAccessCode,
          pseudo,
          dateDebut,
          jdtStatus,
          standbySince,
          closedAt,
          standbyPeriods,
        },
        user.uid,
        ownerName,
        true
      );
      const keys = Object.keys(payload);
      const badKeys = keys.filter((k) => !ALLOWED_CHANTIER_KEYS.has(k));
      diagInfo = {
        ...diagInfo,
        mode: 'create',
        stage: 'create_set',
        chantierOwnerId: payload.ownerId,
        keysCount: keys.length,
        badKeysCount: badKeys.length,
      };

      try {
        await setDoc(ref, payload);
      } catch (createErr) {
        const code = (createErr as { code?: string })?.code || '';
        if (code === 'permission-denied') {
          diagInfo = { ...diagInfo, stage: 'create_recover_check' };
          const liveSnap = await getDocFromServer(ref).catch(() => null);
          const liveData = liveSnap?.exists() ? liveSnap.data() : null;
          if (
            liveData &&
            (!liveData.ownerId ||
              liveData.ownerId === user.uid ||
              isAdminEmail(user.email))
          ) {
            return await writeFullSanitizedChantier(liveData);
          }
        }
        throw createErr;
      }

      const savedNew: Chantier = {
        ...chantier,
        id,
        ownerId: user.uid,
        ownerName,
        visibility: 'private',
        readerIds: payload.readerIds,
        readerEmails,
        delegateEmails,
        delegateName,
        readerAccessCode,
        pseudo,
        postes: safePostes,
        dateDebut,
        jdtStatus,
        standbySince,
        closedAt,
        standbyPeriods,
      };
      if (readerAccessCode) {
        await syncDossierAccessGrant(savedNew, user, ownerName, readerAccessCode);
      }
      return savedNew;
    }

    const serverChData = existingSnap?.exists() ? existingSnap.data() : null;
    const isOwner =
      (serverChData?.ownerId || chantier.ownerId) === user.uid ||
      isAdminEmail(user.email);

    if (
      serverChData &&
      !existingSnap?.metadata.hasPendingWrites &&
      isOwner &&
      serverChantierNeedsSchemaCleanup(serverChData, id)
    ) {
      return await writeFullSanitizedChantier(serverChData);
    }

    const updateFields: Record<string, unknown> = {
      readerEmails,
      delegateEmails,
      delegateName,
      readerAccessCode,
      pseudo,
      numero: clampStr(chantier.numero, 100),
      projet: clampStr(chantier.projet, 250),
      entrepriseNom: clampStr(chantier.entrepriseNom, 200),
      entrepriseAdresse: clampStr(chantier.entrepriseAdresse, 500),
      references: clampStr(chantier.references, 150),
      adresseChantier: clampStr(chantier.adresseChantier, 500),
      horaireDebut: clampStr(chantier.horaireDebut || '07:30', 20),
      horaireFin: clampStr(chantier.horaireFin || '16:30', 20),
      preposeSurveillance: clampStr(chantier.preposeSurveillance, 150),
      postes: safePostes,
      dateDebut,
      jdtStatus,
      standbySince,
      closedAt,
      standbyPeriods,
      updatedAt: serverTimestamp(),
    };

    diagInfo = {
      ...diagInfo,
      mode: 'update',
      stage: 'update_patch',
      isOwner,
      serverExists: Boolean(existingSnap?.exists()),
      serverOwnerId: typeof serverChData?.ownerId === 'string' ? serverChData.ownerId : '',
      hasCreatedAtTs: isFirestoreTimestamp(serverChData?.createdAt),
    };

    try {
      await updateDoc(ref, updateFields);

      // Sync chantierReaderEmails & chantierDelegateEmails across all existing journals
      try {
        const ownerQueryId =
          (typeof serverChData?.ownerId === 'string' && serverChData.ownerId) ||
          chantier.ownerId ||
          user.uid;
        const jSnap = await getDocs(
          query(
            collection(db, 'chantiers', id, 'journaux'),
            where('chantierOwnerId', '==', ownerQueryId)
          )
        );
        const docsToSync = jSnap.docs.filter((d) => {
          const existingEmails = clampEmailList(d.data().chantierReaderEmails, 3);
          const existingDelegates = clampEmailList(
            d.data().chantierDelegateEmails,
            3
          );
          const readerDiff =
            existingEmails.length !== readerEmails.length ||
            existingEmails.some((e, idx) => e !== readerEmails[idx]);
          const delegateDiff =
            existingDelegates.length !== delegateEmails.length ||
            existingDelegates.some((e, idx) => e !== delegateEmails[idx]);
          return readerDiff || delegateDiff;
        });
        for (let i = 0; i < docsToSync.length; i += 350) {
          const batch = writeBatch(db);
          docsToSync.slice(i, i + 350).forEach((d) => {
            batch.update(d.ref, {
              chantierReaderEmails: readerEmails,
              chantierDelegateEmails: delegateEmails,
              updatedAt: serverTimestamp(),
            });
          });
          await batch.commit();
        }
      } catch {
        // Non-fatal if offline; new journals will read chantier.readerEmails / delegateEmails
      }

      const resolvedOwnerId =
        (typeof serverChData?.ownerId === 'string' && serverChData.ownerId) ||
        chantier.ownerId ||
        user.uid;
      const savedExisting: Chantier = {
        ...chantier,
        id,
        ownerId: resolvedOwnerId,
        ownerName,
        visibility: 'private',
        readerIds: chantier.readerIds || [],
        readerEmails,
        delegateEmails,
        delegateName,
        readerAccessCode,
        pseudo,
        postes: safePostes,
        dateDebut,
        jdtStatus,
        standbySince,
        closedAt,
        standbyPeriods,
      };
      await syncDossierAccessGrant(savedExisting, user, ownerName, readerAccessCode);
      return savedExisting;
    } catch (updateErr) {
      const code = (updateErr as { code?: string })?.code || '';
      if (code === 'not-found') {
        return await writeFullSanitizedChantier(null);
      }
      if (code === 'permission-denied' && isOwner) {
        diagInfo = { ...diagInfo, stage: 'update_recover' };
        const liveSnap = await getDocFromServer(ref).catch(() => null);
        const liveData = liveSnap?.exists() ? liveSnap.data() : serverChData;
        if (
          !liveData ||
          !liveData.ownerId ||
          liveData.ownerId === user.uid ||
          isAdminEmail(user.email)
        ) {
          return await writeFullSanitizedChantier(liveData || null);
        }
      }
      throw updateErr;
    }
  } catch (error) {
    const errCode = (error as { code?: string })?.code || '';
    const baseMsg = error instanceof Error ? error.message : String(error);
    diagInfo = {
      ...diagInfo,
      rawCode: errCode || 'unknown',
      rawMsg: baseMsg.slice(0, 180),
    };
    if (errCode === 'permission-denied' && user.email) {
      const privateProbe = await setDoc(
        doc(db, 'users', user.uid, 'private', 'info'),
        {
          email: clampStr(user.email.trim().toLowerCase(), 200),
          updatedAt: serverTimestamp(),
        }
      )
        .then(() => 'ok')
        .catch((probeErr) => (probeErr as { code?: string })?.code || String(probeErr));
      diagInfo = { ...diagInfo, privateProbe };
    }
    console.error('saveChantierCloud diag:', JSON.stringify(diagInfo));
    const enriched = new Error(`${baseMsg} | diag=${JSON.stringify(diagInfo)}`);
    handleFirestoreError(enriched, OperationType.WRITE, `chantiers/${id}`);
  }
}

export async function deleteChantierCloud(
  chantierId: string,
  ownerId?: string
): Promise<void> {
  const id = sanitizeDocId(chantierId);
  const uidToUse = ownerId || auth.currentUser?.uid || '';
  try {
    if (!uidToUse) {
      throw new Error('Utilisateur non authentifié.');
    }

    const parentRef = doc(db, 'chantiers', id);
    const parentSnap = await getDocPreferServer(parentRef).catch(() => null);
    const knownJournalIds = Array.isArray(parentSnap?.data()?.journalIds)
      ? (parentSnap!.data()!.journalIds as unknown[]).map(String)
      : [];

    const jQuery = query(
      collection(db, 'chantiers', id, 'journaux'),
      where('chantierOwnerId', '==', uidToUse)
    );
    let jSnap;
    try {
      jSnap = await getDocsFromServer(jQuery);
    } catch (err) {
      if (isOfflineError(err)) {
        jSnap = await getDocs(jQuery);
      } else {
        throw err;
      }
    }

    const deletedIds = new Set<string>();
    for (let i = 0; i < jSnap.docs.length; i += 400) {
      const batch = writeBatch(db);
      jSnap.docs.slice(i, i + 400).forEach((d) => {
        deletedIds.add(d.id);
        batch.delete(d.ref);
      });
      await batch.commit();
    }

    const extraIds = knownJournalIds.filter((jId) => jId && !deletedIds.has(jId));
    for (let i = 0; i < extraIds.length; i += 400) {
      const batch = writeBatch(db);
      extraIds.slice(i, i + 400).forEach((jId) => {
        batch.delete(doc(db, 'chantiers', id, 'journaux', sanitizeDocId(jId)));
      });
      await batch.commit().catch(() => {});
    }

    // Best-effort cleanup of share invites, active shares, and dossier grants
    await Promise.all([
      getDocs(query(collection(db, 'dossier_access'), where('ownerId', '==', uidToUse)))
        .then(async (snap) => {
          const targets = snap.docs.filter((d) => d.data().chantierId === id);
          for (let i = 0; i < targets.length; i += 400) {
            const batch = writeBatch(db);
            targets.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
            await batch.commit();
          }
        })
        .catch(() => {}),
      getDocs(query(collection(db, 'shareInvites'), where('ownerId', '==', uidToUse)))
        .then(async (snap) => {
          const targets = snap.docs.filter((d) => d.data().chantierId === id);
          for (let i = 0; i < targets.length; i += 400) {
            const batch = writeBatch(db);
            targets.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
            await batch.commit();
          }
        })
        .catch(() => {}),
      getDocs(
        query(collection(db, 'chantierShares'), where('chantierOwnerId', '==', uidToUse))
      )
        .then(async (snap) => {
          const targets = snap.docs.filter((d) => d.data().chantierId === id);
          for (let i = 0; i < targets.length; i += 400) {
            const batch = writeBatch(db);
            targets.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
            await batch.commit();
          }
        })
        .catch(() => {}),
    ]);

    await deleteDoc(parentRef);
    removeCachedJournals(id);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `chantiers/${id}`);
  }
}

const ALLOWED_JOURNAL_KEYS = new Set([
  'id',
  'chantierId',
  'chantierOwnerId',
  'chantierReaderIds',
  'chantierReaderEmails',
  'chantierDelegateEmails',
  'preposeSurveillance',
  'authorId',
  'authorName',
  'status',
  'specialType',
  'periodStart',
  'periodEnd',
  'journalNum',
  'date',
  'horaireDebut',
  'horaireFin',
  'tempMatin',
  'tempApresMidi',
  'etatAtmo',
  'ouvriers',
  'travaux',
  'materiel',
  'materiaux',
  'essais',
  'evenements',
  'decisions',
  'visites',
  'sigEntrepreneur',
  'signatureControleur',
  'signatureLecteur',
  'createdAt',
  'updatedAt',
]);

function isFirestoreTimestamp(val: unknown): boolean {
  return Boolean(
    val &&
      typeof val === 'object' &&
      typeof (val as { toMillis?: unknown }).toMillis === 'function'
  );
}

function isValidFirestoreIdValue(val: unknown): val is string {
  return typeof val === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(val);
}

function isBoundedStringArray(val: unknown, maxItems: number): boolean {
  return (
    Array.isArray(val) &&
    val.length <= maxItems &&
    val.every((item) => typeof item === 'string')
  );
}

function hasValidSignatureShape(
  sig: unknown,
  expectedRole: 'controleur' | 'lecteur'
): boolean {
  if (sig == null) return true;
  if (typeof sig !== 'object') return false;
  const rec = sig as Record<string, unknown>;
  const methodStr = String(rec.method || '');
  return (
    rec.role === expectedRole &&
    (methodStr === 'itsme' || methodStr === 'eid') &&
    isValidFirestoreIdValue(rec.signerUid) &&
    typeof rec.signerName === 'string' &&
    rec.signerName.length >= 1 &&
    rec.signerName.length <= 120 &&
    typeof rec.verificationId === 'string' &&
    rec.verificationId.length >= 4 &&
    rec.verificationId.length <= 80 &&
    typeof rec.verifiedAt === 'string' &&
    rec.verifiedAt.length >= 10 &&
    rec.verifiedAt.length <= 40 &&
    typeof rec.signedAt === 'string' &&
    rec.signedAt.length >= 10 &&
    rec.signedAt.length <= 40 &&
    typeof rec.documentSha256 === 'string' &&
    rec.documentSha256.length >= 32 &&
    rec.documentSha256.length <= 128 &&
    typeof rec.cryptoDigest === 'string' &&
    rec.cryptoDigest.length >= 16 &&
    rec.cryptoDigest.length <= 512 &&
    typeof rec.webAuthnUsed === 'boolean'
  );
}

function serverJournalNeedsSchemaCleanup(
  raw: Record<string, unknown>,
  cId: string,
  jId: string
): boolean {
  if (Object.keys(raw).some((k) => !ALLOWED_JOURNAL_KEYS.has(k))) return true;
  if (raw.id !== jId || raw.chantierId !== cId) return true;
  if (!isValidFirestoreIdValue(raw.chantierOwnerId)) return true;
  if (!isValidFirestoreIdValue(raw.authorId)) return true;
  if (typeof raw.authorName !== 'string' || raw.authorName.length > 120) return true;
  if (raw.status !== 'in_progress' && raw.status !== 'completed') return true;
  if (
    typeof raw.journalNum !== 'number' ||
    !Number.isFinite(raw.journalNum) ||
    raw.journalNum < 1 ||
    raw.journalNum > 99999
  ) {
    return true;
  }
  if (typeof raw.date !== 'string' || raw.date.length > 20) return true;
  if (typeof raw.horaireDebut !== 'string' || raw.horaireDebut.length > 20) return true;
  if (typeof raw.horaireFin !== 'string' || raw.horaireFin.length > 20) return true;
  if (typeof raw.tempMatin !== 'string' || raw.tempMatin.length > 20) return true;
  if (typeof raw.tempApresMidi !== 'string' || raw.tempApresMidi.length > 20) return true;
  if (typeof raw.sigEntrepreneur !== 'string' || raw.sigEntrepreneur.length > 150) return true;
  if (
    raw.preposeSurveillance !== undefined &&
    (typeof raw.preposeSurveillance !== 'string' ||
      raw.preposeSurveillance.length > 150)
  ) {
    return true;
  }
  if (
    raw.specialType !== undefined &&
    raw.specialType !== '' &&
    raw.specialType !== 'standby' &&
    raw.specialType !== 'jc' &&
    raw.specialType !== 'jf' &&
    raw.specialType !== 'intemperie'
  ) {
    return true;
  }
  if (
    raw.periodStart !== undefined &&
    (typeof raw.periodStart !== 'string' || raw.periodStart.length > 20)
  ) {
    return true;
  }
  if (
    raw.periodEnd !== undefined &&
    (typeof raw.periodEnd !== 'string' || raw.periodEnd.length > 20)
  ) {
    return true;
  }
  if (!isBoundedStringArray(raw.etatAtmo, 20)) return true;
  if (
    !Array.isArray(raw.ouvriers) ||
    raw.ouvriers.length > 100 ||
    raw.ouvriers.some((o) => !o || typeof o !== 'object')
  ) {
    return true;
  }
  if (
    !isBoundedStringArray(raw.travaux, 200) ||
    !isBoundedStringArray(raw.materiel, 200) ||
    !isBoundedStringArray(raw.materiaux, 200) ||
    !isBoundedStringArray(raw.essais, 200) ||
    !isBoundedStringArray(raw.evenements, 200) ||
    !isBoundedStringArray(raw.decisions, 200) ||
    !isBoundedStringArray(raw.visites, 200)
  ) {
    return true;
  }
  if (!isBoundedStringArray(raw.chantierReaderIds, 25)) return true;
  if (
    raw.chantierReaderEmails !== undefined &&
    !isBoundedStringArray(raw.chantierReaderEmails, 3)
  ) {
    return true;
  }
  if (
    raw.chantierDelegateEmails !== undefined &&
    !isBoundedStringArray(raw.chantierDelegateEmails, 3)
  ) {
    return true;
  }
  if (!hasValidSignatureShape(raw.signatureControleur, 'controleur')) return true;
  if (!hasValidSignatureShape(raw.signatureLecteur, 'lecteur')) return true;
  if (!isFirestoreTimestamp(raw.createdAt)) return true;
  if (!isFirestoreTimestamp(raw.updatedAt)) return true;
  return false;
}

interface ParentChantierResolution {
  chantier: Chantier;
  serverExists: boolean | null;
  serverReadErr: string | null;
  autoHealedParent: boolean;
  serverOwnerId?: string;
  serverReaderIdsLen?: number;
  rawServerOwnerId?: string | null;
  rawServerReaderIdsType?: string;
}

async function resolveLiveParentChantier(
  chantier: Chantier,
  cId: string,
  user?: User | null,
  allowAutoCreateParent = false
): Promise<ParentChantierResolution> {
  let liveChantier: Chantier = { ...chantier, id: cId };
  let serverExists: boolean | null = null;
  let serverReadErr: string | null = null;
  let autoHealedParent = false;
  let rawServerOwnerId: string | null = null;
  let rawServerReaderIdsType = 'unknown';

  try {
    const chSnap = await getDocFromServer(doc(db, 'chantiers', cId));
    serverExists = chSnap.exists();
    if (chSnap.exists()) {
      const chData = chSnap.data();
      rawServerOwnerId =
        typeof chData.ownerId === 'string'
          ? chData.ownerId
          : chData.ownerId === undefined
            ? '<undefined>'
            : `<${typeof chData.ownerId}>`;
      rawServerReaderIdsType = Array.isArray(chData.readerIds)
        ? `list(${chData.readerIds.length})`
        : typeof chData.readerIds;
      liveChantier = {
        ...liveChantier,
        ownerId:
          typeof chData.ownerId === 'string' && chData.ownerId
            ? chData.ownerId
            : liveChantier.ownerId,
        readerIds: Array.isArray(chData.readerIds)
          ? chData.readerIds.map(String)
          : [],
        readerEmails: Array.isArray(chData.readerEmails)
          ? clampEmailList(chData.readerEmails, 3)
          : [],
        delegateEmails: Array.isArray(chData.delegateEmails)
          ? clampEmailList(chData.delegateEmails, 3)
          : [],
      };
    } else if (
      allowAutoCreateParent &&
      user &&
      (!chantier.ownerId ||
        chantier.ownerId === user.uid ||
        isAdminEmail(user.email))
    ) {
      try {
        const savedParent = await saveChantierCloud(
          { ...chantier, id: cId, ownerId: user.uid },
          user
        );
        liveChantier = savedParent;
        serverExists = true;
        autoHealedParent = true;
        rawServerOwnerId = savedParent.ownerId || user.uid;
        rawServerReaderIdsType = `list(${(savedParent.readerIds || []).length})`;
      } catch (healErr) {
        serverReadErr =
          (healErr as { code?: string; message?: string })?.code ||
          (healErr instanceof Error ? healErr.message : String(healErr));
      }
    }
  } catch (err) {
    serverReadErr =
      (err as { code?: string; message?: string })?.code ||
      (err instanceof Error ? err.message : String(err));
    if (isOfflineError(err)) {
      const cachedSnap = await getDoc(doc(db, 'chantiers', cId)).catch(() => null);
      if (cachedSnap && cachedSnap.exists()) {
        const chData = cachedSnap.data();
        liveChantier = {
          ...liveChantier,
          ownerId:
            typeof chData.ownerId === 'string' && chData.ownerId
              ? chData.ownerId
              : liveChantier.ownerId,
          readerIds: Array.isArray(chData.readerIds)
            ? chData.readerIds.map(String)
            : liveChantier.readerIds,
          readerEmails: Array.isArray(chData.readerEmails)
            ? clampEmailList(chData.readerEmails, 3)
            : liveChantier.readerEmails,
          delegateEmails: Array.isArray(chData.delegateEmails)
            ? clampEmailList(chData.delegateEmails, 3)
            : liveChantier.delegateEmails,
        };
      }
    }
  }

  let serverOwnerId: string | undefined;
  let serverReaderIdsLen: number | undefined;
  if (serverExists && liveChantier.ownerId) {
    serverOwnerId = liveChantier.ownerId;
  }
  if (serverExists) {
    serverReaderIdsLen = Array.isArray(liveChantier.readerIds)
      ? liveChantier.readerIds.length
      : -1;
  }

  return {
    chantier: liveChantier,
    serverExists,
    serverReadErr,
    autoHealedParent,
    serverOwnerId,
    serverReaderIdsLen,
    rawServerOwnerId,
    rawServerReaderIdsType,
  };
}

export async function saveJournalCloud(
  journal: Journal,
  chantier: Chantier,
  user: User
): Promise<void> {
  const cId = sanitizeDocId(chantier.id);
  const jId = sanitizeDocId(journal.id);
  const ref = doc(db, 'chantiers', cId, 'journaux', jId);
  let diagInfo: Record<string, unknown> = {
    cId,
    jId,
    uid: user.uid,
    email: user.email || '',
    emailVerified: user.emailVerified,
    date: journal.date || '',
    journalNum: journal.journalNum || 0,
    specialType: journal.specialType || '',
  };

  try {
    let snap: Awaited<ReturnType<typeof getDocPreferServer>>;
    let parentResolution: ParentChantierResolution | null = null;
    try {
      snap = await getDocPreferServer(ref);
    } catch (readErr) {
      const code = (readErr as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        parentResolution = await resolveLiveParentChantier(
          chantier,
          cId,
          user,
          true
        );
        diagInfo = {
          ...diagInfo,
          stage: 'get_journal',
          parentServerExists: parentResolution.serverExists,
          parentServerReadErr: parentResolution.serverReadErr,
          autoHealedParent: parentResolution.autoHealedParent,
          chantierOwnerId: parentResolution.chantier.ownerId || '',
          rawServerOwnerId: parentResolution.rawServerOwnerId,
          rawServerReaderIdsType: parentResolution.rawServerReaderIdsType,
        };
        if (parentResolution.autoHealedParent) {
          snap = await getDocPreferServer(ref);
        } else {
          throw readErr;
        }
      } else {
        throw readErr;
      }
    }

    const authorName =
      user.displayName || user.email?.split('@')[0] || 'Utilisateur';

    if (!snap.exists()) {
      const resolved =
        parentResolution ??
        (await resolveLiveParentChantier(chantier, cId, user, true));
      const liveChantier = resolved.chantier;
      const payload = sanitizeJournalPayload(
        { ...journal, id: jId, chantierId: cId },
        liveChantier,
        user.uid,
        authorName,
        true
      );
      const payloadKeys = Object.keys(payload);
      const badKeys = payloadKeys.filter((k) => !ALLOWED_JOURNAL_KEYS.has(k));
      diagInfo = {
        ...diagInfo,
        mode: 'create',
        chantierOwnerId: payload.chantierOwnerId,
        parentServerOwnerId: resolved.serverOwnerId || '',
        rawServerOwnerId: resolved.rawServerOwnerId,
        rawServerReaderIdsType: resolved.rawServerReaderIdsType,
        parentServerReaderIdsLen: resolved.serverReaderIdsLen ?? null,
        readerIdsCount: payload.chantierReaderIds.length,
        parentServerExists: resolved.serverExists,
        parentServerReadErr: resolved.serverReadErr,
        autoHealedParent: resolved.autoHealedParent,
        keysCount: payloadKeys.length,
        badKeysCount: badKeys.length,
        sigNulls:
          payload.signatureControleur === null &&
          payload.signatureLecteur === null,
        ouvriersValid:
          Array.isArray(payload.ouvriers) &&
          (payload.ouvriers.length === 0 ||
            (typeof payload.ouvriers[0] === 'object' &&
              payload.ouvriers[0] !== null)),
        horaireOk:
          typeof payload.horaireDebut === 'string' &&
          payload.horaireDebut.length <= 20 &&
          typeof payload.horaireFin === 'string' &&
          payload.horaireFin.length <= 20,
        emailsListsOk:
          isBoundedStringArray(payload.chantierReaderEmails, 3) &&
          isBoundedStringArray(payload.chantierDelegateEmails, 3),
        journalNumOk:
          typeof payload.journalNum === 'number' &&
          Number.isFinite(payload.journalNum) &&
          payload.journalNum >= 1 &&
          payload.journalNum <= 99999,
        allStrListsOk:
          isBoundedStringArray(payload.etatAtmo, 20) &&
          isBoundedStringArray(payload.travaux, 200) &&
          isBoundedStringArray(payload.materiel, 200) &&
          isBoundedStringArray(payload.materiaux, 200) &&
          isBoundedStringArray(payload.essais, 200) &&
          isBoundedStringArray(payload.evenements, 200) &&
          isBoundedStringArray(payload.decisions, 200) &&
          isBoundedStringArray(payload.visites, 200),
        idOk:
          isValidFirestoreIdValue(payload.id) &&
          isValidFirestoreIdValue(payload.chantierId),
        ownerIdOk: isValidFirestoreIdValue(payload.chantierOwnerId),
        authorIdOk:
          isValidFirestoreIdValue(payload.authorId) &&
          payload.authorId === user.uid,
        statusOk:
          payload.status === 'in_progress' || payload.status === 'completed',
        specialOk: ['', 'standby', 'jc', 'jf', 'intemperie'].includes(
          payload.specialType
        ),
        dateOk:
          typeof payload.date === 'string' && payload.date.length <= 20,
        authorNameLen: payload.authorName.length,
        preposeLen: payload.preposeSurveillance.length,
        ouvriersLen: payload.ouvriers.length,
        travauxLen: payload.travaux.length,
      };
      if (resolved.serverExists === false && !resolved.autoHealedParent) {
        throw new Error(
          `Missing or insufficient permissions (parentMissing=true; ${resolved.serverReadErr || 'chantier absent sur Firestore'})`
        );
      }
      await setDoc(ref, payload);
      const existingJournalIds = (
        liveChantier as Chantier & { journalIds?: string[] }
      ).journalIds;
      if (!Array.isArray(existingJournalIds) || existingJournalIds.length < 980) {
        await updateDoc(doc(db, 'chantiers', cId), {
          journalIds: arrayUnion(jId),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      return;
    }

    const serverData = snap.data();
    const isOwner =
      (serverData?.chantierOwnerId || chantier.ownerId) === user.uid ||
      isAdminEmail(user.email);
    const hasCtrlSig =
      serverData?.signatureControleur != null &&
      typeof serverData.signatureControleur === 'object' &&
      typeof (serverData.signatureControleur as Record<string, unknown>).verificationId ===
        'string' &&
      String(
        (serverData.signatureControleur as Record<string, unknown>).verificationId
      ).length >= 4;
    const hasReaderSig =
      serverData?.signatureLecteur != null &&
      typeof serverData.signatureLecteur === 'object' &&
      typeof (serverData.signatureLecteur as Record<string, unknown>).verificationId ===
        'string' &&
      String(
        (serverData.signatureLecteur as Record<string, unknown>).verificationId
      ).length >= 4;

    const cancellingSpecial =
      journal.status === 'in_progress' &&
      !journal.specialType &&
      (serverData?.specialType === 'jf' ||
        serverData?.specialType === 'jc' ||
        serverData?.specialType === 'intemperie' ||
        serverData?.specialType === 'standby' ||
        /^(Jour f[ée]ri[ée]|Cong[ée] Entreprise|Intemp[ée]rie|Chantier stat[ée])/i.test(
          String((serverData?.travaux as string[] | undefined)?.[0] || '')
        ));

    const extraServerKeys = Object.keys(serverData || {}).filter(
      (k) => !ALLOWED_JOURNAL_KEYS.has(k)
    );
    diagInfo = {
      ...diagInfo,
      mode: 'update',
      stage: 'update_init',
      isOwner,
      chantierOwnerId:
        typeof serverData?.chantierOwnerId === 'string'
          ? serverData.chantierOwnerId
          : chantier.ownerId || '',
      hasPendingWrites: snap.metadata.hasPendingWrites,
      serverStatus: serverData?.status,
      serverSpecialType: serverData?.specialType,
      cancellingSpecial,
      hasCreatedAtTs: isFirestoreTimestamp(serverData?.createdAt),
      extraKeysCount: extraServerKeys.length,
    };

    if (hasCtrlSig || hasReaderSig) {
      throw new Error(
        'Cette page a déjà été signée par un membre et ne peut plus être modifiée.'
      );
    }

    if (!isOwner && serverData?.status === 'completed' && !cancellingSpecial) {
      throw new Error(
        'Ce journal a déjà été validé et ne peut plus être modifié par un rédacteur remplaçant.'
      );
    }

    const writeFullSanitizedJournal = async (
      rawServer: Record<string, unknown>,
      stageLabel: string
    ): Promise<void> => {
      const resolvedParent = await resolveLiveParentChantier(
        chantier,
        cId,
        user,
        false
      );
      const liveChantier = resolvedParent.chantier;
      const validCreatedAt = isFirestoreTimestamp(rawServer.createdAt)
        ? rawServer.createdAt
        : undefined;
      const validAuthorId =
        isOwner && isValidFirestoreIdValue(rawServer.authorId)
          ? rawServer.authorId
          : user.uid;
      const resolvedAuthorName =
        isOwner &&
        typeof rawServer.authorName === 'string' &&
        rawServer.authorName.trim()
          ? rawServer.authorName.slice(0, 120)
          : authorName;

      const cleanPayload = sanitizeJournalPayload(
        {
          ...journal,
          id: jId,
          chantierId: cId,
          signatureControleur: null,
          signatureLecteur: null,
        },
        liveChantier,
        validAuthorId,
        resolvedAuthorName,
        !validCreatedAt,
        validCreatedAt
      );
      const cleanKeys = Object.keys(cleanPayload);
      const badKeys = cleanKeys.filter((k) => !ALLOWED_JOURNAL_KEYS.has(k));
      const rawExtraKeys = Object.keys(rawServer).filter(
        (k) => !ALLOWED_JOURNAL_KEYS.has(k)
      );
      diagInfo = {
        ...diagInfo,
        stage: stageLabel,
        chantierOwnerId: cleanPayload.chantierOwnerId,
        parentServerExists: resolvedParent.serverExists,
        parentServerReadErr: resolvedParent.serverReadErr,
        parentServerOwnerId: resolvedParent.serverOwnerId || '',
        rawServerOwnerId: resolvedParent.rawServerOwnerId,
        existingOwnerId:
          typeof rawServer.chantierOwnerId === 'string'
            ? rawServer.chantierOwnerId
            : `<${typeof rawServer.chantierOwnerId}>`,
        existingAuthorId:
          typeof rawServer.authorId === 'string'
            ? rawServer.authorId
            : `<${typeof rawServer.authorId}>`,
        hasCreatedAtTs: Boolean(validCreatedAt),
        serverCtrlSigType:
          rawServer.signatureControleur === null
            ? 'null'
            : typeof rawServer.signatureControleur,
        serverReaderSigType:
          rawServer.signatureLecteur === null
            ? 'null'
            : typeof rawServer.signatureLecteur,
        extraKeysCount: rawExtraKeys.length,
        badKeysCount: badKeys.length,
        sigNulls:
          cleanPayload.signatureControleur === null &&
          cleanPayload.signatureLecteur === null,
        ouvriersValid:
          Array.isArray(cleanPayload.ouvriers) &&
          (cleanPayload.ouvriers.length === 0 ||
            (typeof cleanPayload.ouvriers[0] === 'object' &&
              cleanPayload.ouvriers[0] !== null)),
        horaireOk:
          typeof cleanPayload.horaireDebut === 'string' &&
          cleanPayload.horaireDebut.length <= 20 &&
          typeof cleanPayload.horaireFin === 'string' &&
          cleanPayload.horaireFin.length <= 20,
        emailsListsOk:
          isBoundedStringArray(cleanPayload.chantierReaderEmails, 3) &&
          isBoundedStringArray(cleanPayload.chantierDelegateEmails, 3),
        readerIdsOk:
          isBoundedStringArray(cleanPayload.chantierReaderIds, 25) &&
          cleanPayload.chantierReaderIds.every((idVal) => isValidFirestoreIdValue(idVal)),
        journalNumOk:
          typeof cleanPayload.journalNum === 'number' &&
          Number.isFinite(cleanPayload.journalNum) &&
          cleanPayload.journalNum >= 1 &&
          cleanPayload.journalNum <= 99999,
        scalarsOk:
          typeof cleanPayload.authorName === 'string' &&
          cleanPayload.authorName.length <= 120 &&
          typeof cleanPayload.preposeSurveillance === 'string' &&
          cleanPayload.preposeSurveillance.length <= 150 &&
          (cleanPayload.status === 'in_progress' || cleanPayload.status === 'completed') &&
          ['', 'standby', 'jc', 'jf', 'intemperie'].includes(cleanPayload.specialType) &&
          typeof cleanPayload.periodStart === 'string' &&
          cleanPayload.periodStart.length <= 20 &&
          typeof cleanPayload.periodEnd === 'string' &&
          cleanPayload.periodEnd.length <= 20 &&
          typeof cleanPayload.date === 'string' &&
          cleanPayload.date.length <= 20 &&
          typeof cleanPayload.tempMatin === 'string' &&
          cleanPayload.tempMatin.length <= 20 &&
          typeof cleanPayload.tempApresMidi === 'string' &&
          cleanPayload.tempApresMidi.length <= 20 &&
          typeof cleanPayload.sigEntrepreneur === 'string' &&
          cleanPayload.sigEntrepreneur.length <= 150,
        allStrListsOk:
          isBoundedStringArray(cleanPayload.etatAtmo, 20) &&
          isBoundedStringArray(cleanPayload.travaux, 200) &&
          isBoundedStringArray(cleanPayload.materiel, 200) &&
          isBoundedStringArray(cleanPayload.materiaux, 200) &&
          isBoundedStringArray(cleanPayload.essais, 200) &&
          isBoundedStringArray(cleanPayload.evenements, 200) &&
          isBoundedStringArray(cleanPayload.decisions, 200) &&
          isBoundedStringArray(cleanPayload.visites, 200),
        idOk:
          isValidFirestoreIdValue(cleanPayload.id) &&
          isValidFirestoreIdValue(cleanPayload.chantierId),
        ownerIdOk: isValidFirestoreIdValue(cleanPayload.chantierOwnerId),
        authorIdOk: isValidFirestoreIdValue(cleanPayload.authorId),
      };
      await setDoc(ref, cleanPayload);
    };

    if (
      !snap.metadata.hasPendingWrites &&
      isOwner &&
      serverJournalNeedsSchemaCleanup(serverData, cId, jId)
    ) {
      await writeFullSanitizedJournal(serverData, 'schema_cleanup_set');
      return;
    }

    const status: JournalStatus =
      journal.status === 'completed' ? 'completed' : 'in_progress';
    const specialType: 'standby' | 'jc' | 'jf' | 'intemperie' | '' =
      journal.specialType === 'standby' ||
      journal.specialType === 'jc' ||
      journal.specialType === 'jf' ||
      journal.specialType === 'intemperie'
        ? journal.specialType
        : '';

    const updatePayload: Record<string, unknown> = {
      status,
      specialType,
      periodStart: clampStr(journal.periodStart || '', 20),
      periodEnd: clampStr(journal.periodEnd || '', 20),
      journalNum: Math.max(1, Math.min(99999, Number(journal.journalNum) || 1)),
      date: clampStr(journal.date, 20),
      horaireDebut: clampStr(journal.horaireDebut, 20),
      horaireFin: clampStr(journal.horaireFin, 20),
      tempMatin: clampStr(journal.tempMatin, 20),
      tempApresMidi: clampStr(journal.tempApresMidi, 20),
      etatAtmo: clampStrList(journal.etatAtmo, 20, 160),
      ouvriers: (Array.isArray(journal.ouvriers) ? journal.ouvriers : [])
        .slice(0, 100)
        .map((o) => ({
          firme: clampStr(o?.firme, 150),
          metier: clampStr(o?.metier, 150),
          nbre: Math.max(0, Math.min(9999, Number(o?.nbre) || 0)),
        })),
      travaux: clampStrList(journal.travaux, 200, 600),
      materiel: clampStrList(journal.materiel, 200, 400),
      materiaux: clampStrList(journal.materiaux, 200, 400),
      essais: clampStrList(journal.essais, 200, 400),
      evenements: clampStrList(journal.evenements, 200, 500),
      decisions: clampStrList(journal.decisions, 200, 500),
      visites: clampStrList(journal.visites, 200, 400),
      sigEntrepreneur: clampStr(journal.sigEntrepreneur, 150),
      preposeSurveillance: clampStr(journal.preposeSurveillance || '', 150),
      signatureControleur: null,
      signatureLecteur: null,
      updatedAt: serverTimestamp(),
    };

    if (!isFirestoreTimestamp(serverData?.createdAt)) {
      updatePayload.createdAt = serverTimestamp();
    }

    if (!isOwner && serverData?.authorId !== user.uid) {
      updatePayload.authorId = user.uid;
      updatePayload.authorName = clampStr(authorName, 120);
    }

    try {
      diagInfo = { ...diagInfo, stage: 'update_patch' };
      await updateDoc(ref, updatePayload);
    } catch (updateErr) {
      const code = (updateErr as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        const liveSnap = await getDocFromServer(ref).catch(() => null);
        if (liveSnap && !liveSnap.exists()) {
          const resolvedParent = await resolveLiveParentChantier(
            chantier,
            cId,
            user,
            true
          );
          const liveChantier = resolvedParent.chantier;
          const payload = sanitizeJournalPayload(
            { ...journal, id: jId, chantierId: cId },
            liveChantier,
            user.uid,
            authorName,
            true
          );
          diagInfo = { ...diagInfo, stage: 'update_recover_create' };
          await setDoc(ref, payload);
          return;
        }
        const freshData = liveSnap?.exists() ? liveSnap.data() : serverData;
        const freshCtrlVerif = (
          freshData?.signatureControleur as Record<string, unknown> | null | undefined
        )?.verificationId;
        const freshReaderVerif = (
          freshData?.signatureLecteur as Record<string, unknown> | null | undefined
        )?.verificationId;
        const hasRealCtrl =
          typeof freshCtrlVerif === 'string' && freshCtrlVerif.length >= 4;
        const hasRealReader =
          typeof freshReaderVerif === 'string' && freshReaderVerif.length >= 4;
        if (
          !hasRealCtrl &&
          !hasRealReader &&
          freshData &&
          (isOwner || status !== 'completed' || cancellingSpecial)
        ) {
          await writeFullSanitizedJournal(freshData, 'update_recover_full_set');
          return;
        }
      }
      throw updateErr;
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('déjà été signée par un membre') ||
        error.message.includes('ne peut plus être modifié par un rédacteur remplaçant'))
    ) {
      throw error;
    }
    const errCode = (error as { code?: string })?.code || '';
    const baseMsg = error instanceof Error ? error.message : String(error);
    diagInfo = {
      ...diagInfo,
      rawCode: errCode || 'unknown',
      rawMsg: baseMsg.slice(0, 180),
    };
    if (errCode === 'permission-denied' && user.email) {
      const privateProbe = await setDoc(
        doc(db, 'users', user.uid, 'private', 'info'),
        {
          email: clampStr(user.email.trim().toLowerCase(), 200),
          updatedAt: serverTimestamp(),
        }
      )
        .then(() => 'ok')
        .catch((probeErr) => (probeErr as { code?: string })?.code || String(probeErr));
      let parentProbe = 'skip';
      if ((diagInfo.chantierOwnerId || chantier.ownerId) === user.uid || isAdminEmail(user.email)) {
        parentProbe = await updateDoc(doc(db, 'chantiers', cId), {
          updatedAt: serverTimestamp(),
        })
          .then(() => 'ok')
          .catch((probeErr) => (probeErr as { code?: string })?.code || String(probeErr));
      }
      let journalNoopProbe = 'skip';
      if (diagInfo.mode === 'update') {
        journalNoopProbe = await updateDoc(ref, {
          updatedAt: serverTimestamp(),
        })
          .then(() => 'ok')
          .catch((probeErr) => (probeErr as { code?: string })?.code || String(probeErr));
      }
      diagInfo = { ...diagInfo, privateProbe, parentProbe, journalNoopProbe };
    }
    console.error('saveJournalCloud diag:', JSON.stringify(diagInfo));
    const enriched = new Error(`${baseMsg} | diag=${JSON.stringify(diagInfo)}`);
    handleFirestoreError(
      enriched,
      OperationType.WRITE,
      `chantiers/${cId}/journaux/${jId}`
    );
  }
}

export async function saveJournalsBatchCloud(
  entries: Array<{ journal: Journal; mode: 'create' | 'update' }>,
  chantier: Chantier,
  user: User
): Promise<void> {
  if (!entries.length) return;
  const cId = sanitizeDocId(chantier.id);
  const resolvedParent = await resolveLiveParentChantier(
    chantier,
    cId,
    user,
    true
  );
  if (resolvedParent.serverExists === false && !resolvedParent.autoHealedParent) {
    const batchDiag = {
      cId,
      uid: user.uid,
      emailVerified: user.emailVerified,
      stage: 'batch_parent_missing',
      entriesCount: entries.length,
      parentServerExists: resolvedParent.serverExists,
      parentReadErr: resolvedParent.serverReadErr,
      rawServerOwnerId: resolvedParent.rawServerOwnerId,
    };
    console.error('saveJournalsBatchCloud diag:', JSON.stringify(batchDiag));
    handleFirestoreError(
      new Error(
        `Missing or insufficient permissions (${resolvedParent.serverReadErr || 'chantier absent sur Firestore'}) | diag=${JSON.stringify(batchDiag)}`
      ),
      OperationType.CREATE,
      `chantiers/${cId}/journaux`
    );
  }
  const liveChantier = resolvedParent.chantier;
  const isOwner = liveChantier.ownerId === user.uid || isAdminEmail(user.email);
  const authorName =
    user.displayName || user.email?.split('@')[0] || 'Utilisateur';

  const batchItems: Array<{ jId: string; payload: Record<string, unknown> }> = [];
  const createdIds: string[] = [];
  const sequentialUpdates: Journal[] = [];

  const isValidCreatePayload = (payload: Record<string, unknown>): boolean => {
    const keys = Object.keys(payload);
    if (keys.some((k) => !ALLOWED_JOURNAL_KEYS.has(k))) return false;
    if (!isValidFirestoreIdValue(payload.id)) return false;
    if (!isValidFirestoreIdValue(payload.chantierId)) return false;
    if (!isValidFirestoreIdValue(payload.chantierOwnerId)) return false;
    if (!isValidFirestoreIdValue(payload.authorId)) return false;
    if (payload.signatureControleur !== null || payload.signatureLecteur !== null) {
      return false;
    }
    return true;
  };

  for (const entry of entries) {
    const jId = sanitizeDocId(entry.journal.id);
    if (entry.mode === 'create') {
      const payload = sanitizeJournalPayload(
        { ...entry.journal, id: jId, chantierId: cId },
        liveChantier,
        user.uid,
        authorName,
        true
      );
      if (!isValidCreatePayload(payload)) {
        const badKeysCount = Object.keys(payload).filter(
          (k) => !ALLOWED_JOURNAL_KEYS.has(k)
        ).length;
        const payloadDiag = {
          cId,
          jId,
          uid: user.uid,
          stage: 'batch_invalid_payload',
          badKeysCount,
          chantierOwnerId: payload.chantierOwnerId,
          authorId: payload.authorId,
        };
        handleFirestoreError(
          new Error(
            `Payload journal invalide avant envoi (${cId}/${jId}) | diag=${JSON.stringify(payloadDiag)}`
          ),
          OperationType.CREATE,
          `chantiers/${cId}/journaux/${jId}`
        );
      }
      batchItems.push({ jId, payload });
      createdIds.push(jId);
      continue;
    }

    const rawCreatedAt = (entry.journal as Journal & { createdAt?: unknown }).createdAt;
    const rawAuthorId = entry.journal.authorId;
    const rawAuthorName = entry.journal.authorName;
    const canFastBatchUpdate =
      isFirestoreTimestamp(rawCreatedAt) &&
      !entry.journal.signatureControleur &&
      !entry.journal.signatureLecteur &&
      (isOwner ||
        (entry.journal.status !== 'completed' &&
          (!isValidFirestoreIdValue(rawAuthorId) || rawAuthorId === user.uid)));

    if (canFastBatchUpdate) {
      const validAuthorId = isValidFirestoreIdValue(rawAuthorId)
        ? rawAuthorId
        : user.uid;
      const resolvedAuthorName =
        typeof rawAuthorName === 'string' && rawAuthorName.trim()
          ? rawAuthorName.slice(0, 120)
          : authorName;
      const payload = sanitizeJournalPayload(
        {
          ...entry.journal,
          id: jId,
          chantierId: cId,
          signatureControleur: null,
          signatureLecteur: null,
        },
        liveChantier,
        validAuthorId,
        resolvedAuthorName,
        false,
        rawCreatedAt
      );
      batchItems.push({ jId, payload });
    } else {
      sequentialUpdates.push(entry.journal);
    }
  }

  const BATCH_CONCURRENCY = 10;
  for (let i = 0; i < batchItems.length; i += BATCH_CONCURRENCY) {
    const chunk = batchItems.slice(i, i + BATCH_CONCURRENCY);
    await Promise.all(
      chunk.map(async (item) => {
        try {
          await setDoc(doc(db, 'chantiers', cId, 'journaux', item.jId), item.payload);
        } catch (err) {
          console.warn('saveJournalsBatchCloud single-doc fallback:', err);
          const matched = entries.find(
            (e) => sanitizeDocId(e.journal.id) === item.jId
          );
          if (!matched) {
            handleFirestoreError(
              err,
              OperationType.WRITE,
              `chantiers/${cId}/journaux/${item.jId}`
            );
          }
          await saveJournalCloud(matched.journal, liveChantier, user);
        }
      })
    );
  }

  const FALLBACK_CONCURRENCY = 5;
  for (let i = 0; i < sequentialUpdates.length; i += FALLBACK_CONCURRENCY) {
    const chunk = sequentialUpdates.slice(i, i + FALLBACK_CONCURRENCY);
    await Promise.all(chunk.map((j) => saveJournalCloud(j, liveChantier, user)));
  }

  if (createdIds.length > 0) {
    const existingJournalIds = (
      liveChantier as Chantier & { journalIds?: string[] }
    ).journalIds;
    const currentCount = Array.isArray(existingJournalIds)
      ? existingJournalIds.length
      : 0;
    const remainingCapacity = Math.max(0, 980 - currentCount);
    const boundedIds = createdIds.slice(0, remainingCapacity);
    for (let i = 0; i < boundedIds.length; i += 200) {
      const chunkIds = boundedIds.slice(i, i + 200);
      await updateDoc(doc(db, 'chantiers', cId), {
        journalIds: arrayUnion(...chunkIds),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }
}

function sanitizeSignatureRecord(sig: PageSignatureRecord): PageSignatureRecord {
  const clean: PageSignatureRecord = {
    role: sig.role,
    method: 'eid',
    signerUid: sanitizeDocId(sig.signerUid),
    signerName: clampStr(sig.signerName, 120) || 'Signataire',
    signerEmail: clampStr(sig.signerEmail, 200),
    nationalIdHash: clampStr(sig.nationalIdHash, 128),
    verificationId: clampStr(sig.verificationId, 80),
    verifiedAt: clampStr(sig.verifiedAt, 40),
    signedAt: clampStr(sig.signedAt, 40),
    documentSha256: clampStr(sig.documentSha256, 128),
    cryptoDigest: clampStr(sig.cryptoDigest, 512),
    webAuthnUsed: Boolean(sig.webAuthnUsed),
  };
  if (typeof sig.hardwareVerified === 'boolean') {
    clean.hardwareVerified = sig.hardwareVerified;
  }
  if (typeof sig.certIssuer === 'string' && sig.certIssuer) {
    clean.certIssuer = clampStr(sig.certIssuer, 160);
  }
  if (typeof sig.certSerial === 'string' && sig.certSerial) {
    clean.certSerial = clampStr(sig.certSerial, 80);
  }
  if (typeof sig.certThumbprint === 'string' && sig.certThumbprint) {
    clean.certThumbprint = clampStr(sig.certThumbprint, 128);
  }
  if (typeof sig.certValidTo === 'string' && sig.certValidTo) {
    clean.certValidTo = clampStr(sig.certValidTo, 40);
  }
  if (typeof sig.ocspStatus === 'string' && sig.ocspStatus) {
    clean.ocspStatus = clampStr(sig.ocspStatus, 32);
  }
  if (typeof sig.signatureAlgorithm === 'string' && sig.signatureAlgorithm) {
    clean.signatureAlgorithm = clampStr(sig.signatureAlgorithm, 40);
  }
  if (typeof sig.eidSignatureB64 === 'string' && sig.eidSignatureB64) {
    clean.eidSignatureB64 = clampStr(sig.eidSignatureB64, 1024);
  }
  return clean;
}

export async function signJournalPageCloud(
  chantierId: string,
  journalId: string,
  role: 'controleur' | 'lecteur',
  rawSignature: PageSignatureRecord,
  chantier?: Chantier,
  journal?: Journal,
  user?: User | null
): Promise<void> {
  const signature = sanitizeSignatureRecord(rawSignature);
  const cId = sanitizeDocId(chantierId);
  const jId = sanitizeDocId(journalId);
  const ref = doc(db, 'chantiers', cId, 'journaux', jId);
  let diagInfo: Record<string, unknown> = { role, cId, jId };

  try {
    const serverSnap = await getDocFromServer(ref);
    if (!serverSnap.exists()) {
      diagInfo = { ...diagInfo, serverExists: false };
      if (role === 'controleur' && chantier && journal && user) {
        const resolvedParent = await resolveLiveParentChantier(
          chantier,
          cId,
          user,
          true
        );
        const liveChantier = resolvedParent.chantier;
        const authorName =
          user.displayName || user.email?.split('@')[0] || signature.signerName || 'Utilisateur';
        const createPayload = sanitizeJournalPayload(
          {
            ...journal,
            id: jId,
            chantierId: cId,
            status: 'completed',
            signatureControleur: null,
            signatureLecteur: null,
          },
          liveChantier,
          user.uid,
          authorName,
          true
        );
        await setDoc(ref, createPayload);
        await updateDoc(doc(db, 'chantiers', cId), {
          journalIds: arrayUnion(jId),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        await updateDoc(ref, {
          signatureControleur: signature,
          updatedAt: serverTimestamp(),
        });
        return;
      }
      throw new Error(
        'Ce journal n’est pas encore synchronisé sur le serveur. Actualisez la page et réessayez.'
      );
    }

    const serverData = serverSnap.data();
    const isOwner =
      (serverData.chantierOwnerId || chantier?.ownerId) === user?.uid ||
      isAdminEmail(user?.email);
    diagInfo = {
      ...diagInfo,
      serverExists: true,
      isOwner,
      serverKeys: Object.keys(serverData).sort(),
      hasCreatedAtTs: isFirestoreTimestamp(serverData.createdAt),
      hasValidAuthorId: isValidFirestoreIdValue(serverData.authorId),
      chantierOwnerMatchesUser: serverData.chantierOwnerId === user?.uid,
      statusOnServer: serverData.status,
    };

    if (role === 'controleur') {
      const hasValidCtrlSig =
        serverData.signatureControleur != null &&
        typeof serverData.signatureControleur === 'object' &&
        isValidFirestoreIdValue(
          (serverData.signatureControleur as Record<string, unknown>).signerUid
        );

      if (hasValidCtrlSig) {
        throw new Error(
          'Cette page est déjà signée par le contrôleur. Cliquez sur Actualiser.'
        );
      }

      if (!isOwner) {
        if (serverData.status !== 'completed') {
          throw new Error(
            'Cette page doit être marquée comme terminée avant de pouvoir être signée.'
          );
        }
        diagInfo = { ...diagInfo, writeMode: 'updateDoc_delegate' };
        await updateDoc(ref, {
          signatureControleur: signature,
          preposeSurveillance: clampStr(
            journal?.preposeSurveillance ||
              (typeof serverData.preposeSurveillance === 'string'
                ? serverData.preposeSurveillance
                : '') ||
              signature.signerName,
            150
          ),
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const hasValidReaderSig =
        serverData.signatureLecteur != null &&
        typeof serverData.signatureLecteur === 'object' &&
        isValidFirestoreIdValue(
          (serverData.signatureLecteur as Record<string, unknown>).signerUid
        );

      // When reader hasn't signed yet, always write a complete sanitized document via setDoc
      // so any legacy/missing/extra fields are healed atomically together with signatureControleur.
      if (!hasValidReaderSig && chantier && journal && user) {
        const resolvedParent = await resolveLiveParentChantier(
          chantier,
          cId,
          user,
          false
        );
        const liveChantier = resolvedParent.chantier;
        const validCreatedAt = isFirestoreTimestamp(serverData.createdAt)
          ? serverData.createdAt
          : undefined;
        const validAuthorId = isValidFirestoreIdValue(serverData.authorId)
          ? serverData.authorId
          : user.uid;
        const resolvedAuthorName =
          typeof serverData.authorName === 'string' &&
          serverData.authorName.trim() &&
          serverData.authorName.length <= 120
            ? serverData.authorName
            : clampStr(
                journal.authorName ||
                  user.displayName ||
                  signature.signerName ||
                  'Contrôleur',
                120
              );

        const fullPayload = sanitizeJournalPayload(
          {
            ...journal,
            id: jId,
            chantierId: cId,
            status: 'completed',
            signatureControleur: signature,
            signatureLecteur: null,
          },
          liveChantier,
          validAuthorId,
          resolvedAuthorName,
          !validCreatedAt,
          validCreatedAt
        );
        diagInfo = {
          ...diagInfo,
          writeMode: 'setDoc_full',
          liveOwnerMatchesUser: liveChantier.ownerId === user.uid,
          usedExistingCreatedAt: Boolean(validCreatedAt),
        };
        await setDoc(ref, fullPayload);
        return;
      }

      const patch: Record<string, unknown> = {
        signatureControleur: signature,
        status: 'completed',
        updatedAt: serverTimestamp(),
      };
      if (!hasValidReaderSig && serverData.signatureLecteur !== null) {
        patch.signatureLecteur = null;
      }
      if (!isBoundedStringArray(serverData.chantierReaderIds, 25)) {
        patch.chantierReaderIds = clampStrList(
          chantier?.readerIds || [],
          25,
          128
        ).filter((id) => /^[a-zA-Z0-9_-]+$/.test(id));
      }
      if (!isBoundedStringArray(serverData.chantierReaderEmails, 3)) {
        patch.chantierReaderEmails = clampEmailList(
          chantier?.readerEmails || [],
          3
        );
      }
      if (!isValidFirestoreIdValue(serverData.authorId)) {
        patch.authorId =
          user?.uid ||
          (isValidFirestoreIdValue(serverData.chantierOwnerId)
            ? serverData.chantierOwnerId
            : chantier?.ownerId) ||
          signature.signerUid;
      }
      if (
        typeof serverData.authorName !== 'string' ||
        !serverData.authorName.trim() ||
        serverData.authorName.length > 120
      ) {
        patch.authorName = clampStr(
          journal?.authorName || signature.signerName || 'Contrôleur',
          120
        );
      }
      if (!isFirestoreTimestamp(serverData.createdAt)) {
        patch.createdAt = serverTimestamp();
      }

      diagInfo = { ...diagInfo, writeMode: 'updateDoc_patch', patchKeys: Object.keys(patch) };
      await updateDoc(ref, patch);
      return;
    }

    // Reader (lecteur) role
    if (serverData.signatureLecteur != null) {
      throw new Error(
        'Cette page est déjà signée par le lecteur autorisé. Cliquez sur Actualiser.'
      );
    }
    if (serverData.status !== 'completed') {
      throw new Error(
        'Cette page n’est pas encore marquée comme terminée sur le serveur.'
      );
    }

    diagInfo = { ...diagInfo, writeMode: 'updateDoc_reader' };
    await updateDoc(ref, {
      signatureLecteur: signature,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      !error.message.includes('permission') &&
      !error.message.includes('Missing or insufficient') &&
      (error.message.includes('déjà signée') ||
        error.message.includes('pas encore') ||
        error.message.includes('synchronisé') ||
        error.message.includes('rédacteur remplaçant') ||
        error.message.includes('marquée comme terminée'))
    ) {
      throw error;
    }
    console.error('signJournalPageCloud diag:', JSON.stringify(diagInfo));
    const baseMsg = error instanceof Error ? error.message : String(error);
    const enriched = new Error(`${baseMsg} | diag=${JSON.stringify(diagInfo)}`);
    handleFirestoreError(
      enriched,
      OperationType.UPDATE,
      `chantiers/${cId}/journaux/${jId}`
    );
  }
}

export async function deleteJournalCloud(
  chantierId: string,
  journalId: string
): Promise<void> {
  const cId = sanitizeDocId(chantierId);
  const jId = sanitizeDocId(journalId);
  try {
    await deleteDoc(doc(db, 'chantiers', cId, 'journaux', jId));
    await updateDoc(doc(db, 'chantiers', cId), {
      journalIds: arrayRemove(jId),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `chantiers/${cId}/journaux/${jId}`
    );
  }
}

// ---------------------------------------------------------------------------
// Temporary Share Invites & Grants (Validity in MONTHS, default 36 = 3 ans)
// ---------------------------------------------------------------------------

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `JDT-${suffix}`;
}

export async function createShareInvite(
  chantier: Chantier,
  user: User,
  label: string,
  durationMonths: number
): Promise<ShareInvite> {
  const safeMonths = Math.max(1, Math.min(120, Math.round(durationMonths)));
  const code = generateInviteCode();
  const expiresAtDate = new Date();
  expiresAtDate.setMonth(expiresAtDate.getMonth() + safeMonths);
  const expiresTs = Timestamp.fromDate(expiresAtDate);
  const ownerName =
    user.displayName || user.email?.split('@')[0] || 'Contrôleur INASEP';

  const payload = {
    code,
    chantierId: sanitizeDocId(chantier.id),
    chantierNumero: clampStr(chantier.numero, 100),
    chantierProjet: clampStr(chantier.projet, 250),
    ownerId: user.uid,
    ownerName: clampStr(ownerName, 120),
    label: clampStr(label.trim() || 'Lecteur temporaire', 150),
    active: true,
    usedByUid: '',
    expiresAt: expiresTs,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'shareInvites', code), payload);
    return {
      code,
      chantierId: payload.chantierId,
      chantierNumero: payload.chantierNumero,
      chantierProjet: payload.chantierProjet,
      ownerId: payload.ownerId,
      ownerName: payload.ownerName,
      label: payload.label,
      active: true,
      usedByUid: '',
      expiresAtMs: expiresAtDate.getTime(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `shareInvites/${code}`);
  }
}

export async function fetchOwnerShareDataOnce(
  chantierId: string,
  ownerId: string
): Promise<{ invites: ShareInvite[]; shares: ChantierShare[] }> {
  try {
    const [invSnap, shSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'shareInvites'), where('ownerId', '==', ownerId))
      ),
      getDocs(
        query(
          collection(db, 'chantierShares'),
          where('chantierOwnerId', '==', ownerId)
        )
      ),
    ]);

    const invites: ShareInvite[] = invSnap.docs
      .map((d) => {
        const raw = d.data();
        return {
          code: String(raw.code || d.id),
          chantierId: String(raw.chantierId),
          chantierNumero: String(raw.chantierNumero || ''),
          chantierProjet: String(raw.chantierProjet || ''),
          ownerId: String(raw.ownerId),
          ownerName: String(raw.ownerName || ''),
          label: String(raw.label || ''),
          active: Boolean(raw.active),
          usedByUid: String(raw.usedByUid || ''),
          expiresAtMs: raw.expiresAt?.toMillis?.() ?? 0,
        };
      })
      .filter((inv) => inv.chantierId === chantierId)
      .sort((a, b) => b.expiresAtMs - a.expiresAtMs);

    const shares: ChantierShare[] = shSnap.docs
      .map((d) => {
        const raw = d.data();
        return {
          id: String(raw.id || d.id),
          chantierId: String(raw.chantierId),
          chantierOwnerId: String(raw.chantierOwnerId),
          inviteCode: String(raw.inviteCode),
          readerUid: String(raw.readerUid),
          readerName: String(raw.readerName || ''),
          label: String(raw.label || ''),
          revoked: Boolean(raw.revoked),
          expiresAtMs: raw.expiresAt?.toMillis?.() ?? 0,
        };
      })
      .filter((s) => s.chantierId === chantierId)
      .sort((a, b) => b.expiresAtMs - a.expiresAtMs);

    return { invites, shares };
  } catch {
    return { invites: [], shares: [] };
  }
}

export async function redeemShareInvite(
  rawCode: string,
  user: User
): Promise<{ chantierId: string; chantierProjet: string }> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(code)) {
    throw new Error("Format de code d'accès invalide.");
  }

  const inviteRef = doc(db, 'shareInvites', code);
  const inviteSnap = await getDocFromServer(inviteRef);
  if (!inviteSnap.exists()) {
    throw new Error("Ce code d'accès temporaire n'existe pas ou a été supprimé.");
  }

  const inv = inviteSnap.data();
  const expiresAtMs = inv.expiresAt?.toMillis?.() ?? 0;
  if (!inv.active) {
    throw new Error("Ce code d'accès temporaire a été révoqué.");
  }
  if (expiresAtMs <= Date.now()) {
    throw new Error("Ce code d'accès temporaire a expiré.");
  }
  if (inv.ownerId === user.uid) {
    throw new Error('Vous êtes déjà propriétaire de ce chantier.');
  }
  if (inv.usedByUid && inv.usedByUid !== user.uid) {
    throw new Error("Ce code d'accès a déjà été utilisé par un autre compte.");
  }

  const chantierId = String(inv.chantierId);
  const shareId = `${chantierId}_${user.uid}`;
  const shareRef = doc(db, 'chantierShares', shareId);
  const readerName = clampStr(
    user.displayName || user.email?.split('@')[0] || 'Lecteur',
    120
  );

  try {
    if (!inv.usedByUid) {
      await updateDoc(inviteRef, {
        usedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }

    const existingShare = await getDocFromServer(shareRef);
    if (!existingShare.exists()) {
      await setDoc(shareRef, {
        id: shareId,
        chantierId,
        chantierOwnerId: String(inv.ownerId),
        inviteCode: code,
        readerUid: user.uid,
        readerName,
        label: clampStr(inv.label || readerName, 150),
        revoked: false,
        expiresAt: inv.expiresAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(shareRef, {
        inviteCode: code,
        expiresAt: inv.expiresAt,
        revoked: false,
        label: clampStr(inv.label || readerName, 150),
        readerName,
        updatedAt: serverTimestamp(),
      });
    }

    const chRef = doc(db, 'chantiers', chantierId);
    await updateDoc(chRef, {
      readerIds: arrayUnion(user.uid),
      updatedAt: serverTimestamp(),
    });

    const chSnap = await getDocFromServer(chRef);
    const knownJournalIds: string[] = Array.isArray(chSnap.data()?.journalIds)
      ? chSnap.data()!.journalIds
      : [];

    if (knownJournalIds.length > 0) {
      for (let i = 0; i < knownJournalIds.length; i += 350) {
        const chunk = knownJournalIds.slice(i, i + 350);
        const batch = writeBatch(db);
        chunk.forEach((jId) => {
          batch.update(doc(db, 'chantiers', chantierId, 'journaux', jId), {
            chantierReaderIds: arrayUnion(user.uid),
            updatedAt: serverTimestamp(),
          });
        });
        try {
          await batch.commit();
        } catch {
          await Promise.all(
            chunk.map((jId) =>
              updateDoc(doc(db, 'chantiers', chantierId, 'journaux', jId), {
                chantierReaderIds: arrayUnion(user.uid),
                updatedAt: serverTimestamp(),
              }).catch(() => {})
            )
          );
        }
      }
    }

    return {
      chantierId,
      chantierProjet: String(
        inv.chantierProjet || inv.chantierNumero || chantierId
      ),
    };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `chantierShares/${shareId}`
    );
  }
}

export async function revokeChantierShare(share: ChantierShare): Promise<void> {
  try {
    await updateDoc(doc(db, 'chantierShares', share.id), {
      revoked: true,
      updatedAt: serverTimestamp(),
    });
    if (share.inviteCode) {
      try {
        await updateDoc(doc(db, 'shareInvites', share.inviteCode), {
          active: false,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore if already deleted
      }
    }
    await updateDoc(doc(db, 'chantiers', share.chantierId), {
      readerIds: arrayRemove(share.readerUid),
      updatedAt: serverTimestamp(),
    });
    const jSnap = await getDocs(
      query(
        collection(db, 'chantiers', share.chantierId, 'journaux'),
        where('chantierOwnerId', '==', share.chantierOwnerId)
      )
    );
    for (let i = 0; i < jSnap.docs.length; i += 350) {
      const batch = writeBatch(db);
      jSnap.docs.slice(i, i + 350).forEach((d) => {
        batch.update(d.ref, {
          chantierReaderIds: arrayRemove(share.readerUid),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `chantierShares/${share.id}`
    );
  }
}

export async function redeemDossierPinCode(
  chantierIdOrUrl: string,
  rawPinCode: string,
  user: User
): Promise<{ chantierId: string; chantierProjet: string }> {
  const chantierId = extractChantierIdFromInput(chantierIdOrUrl);
  const pinCode = normalizeDossierPinCode(rawPinCode);

  if (!chantierId) {
    throw new Error(
      'Ouvrez le lien complet reçu par e-mail (ou collez-le dans le champ Dossier) pour identifier le chantier.'
    );
  }
  if (!pinCode) {
    throw new Error('Le code d’accès du dossier doit contenir exactement 6 chiffres.');
  }

  const accessId = `${chantierId}_${pinCode}`;
  const accessRef = doc(db, 'dossier_access', accessId);

  let grantData: Record<string, unknown>;
  try {
    const snap = await getDocFromServer(accessRef);
    if (!snap.exists()) {
      throw new Error(
        'Code d’accès à 6 chiffres incorrect pour ce dossier. Vérifiez le code reçu par e-mail.'
      );
    }
    grantData = snap.data();
  } catch (err) {
    if (err instanceof Error && err.message.includes('Code d’accès')) {
      throw err;
    }
    if (isOfflineError(err)) {
      throw new Error('Connexion Internet requise pour valider ce code de dossier.');
    }
    if (isQuotaExceededError(err)) {
      throw new Error('Quota Firestore temporairement dépassé. Réessayez plus tard.');
    }
    throw new Error(
      'Code d’accès incorrect ou accès refusé pour ce dossier. Vérifiez le lien et le code à 6 chiffres.'
    );
  }

  const expiresAtMs = (grantData.expiresAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
  if (!grantData.active) {
    throw new Error('Ce code d’accès a été désactivé par le contrôleur.');
  }
  if (expiresAtMs <= Date.now()) {
    throw new Error('Ce code d’accès a expiré.');
  }
  if (grantData.ownerId === user.uid) {
    return {
      chantierId,
      chantierProjet: String(
        grantData.chantierProjet || grantData.chantierNumero || chantierId
      ),
    };
  }

  const shareId = `${chantierId}_${user.uid}`;
  const shareRef = doc(db, 'chantierShares', shareId);
  const readerName = clampStr(
    user.displayName || user.email?.split('@')[0] || 'Entrepreneur',
    120
  );

  try {
    const existingShare = await getDocFromServer(shareRef).catch(() => null);
    if (!existingShare || !existingShare.exists()) {
      await setDoc(shareRef, {
        id: shareId,
        chantierId,
        chantierOwnerId: String(grantData.ownerId),
        inviteCode: pinCode,
        readerUid: user.uid,
        readerName,
        label: clampStr(`Accès dossier (${user.email || readerName})`, 150),
        revoked: false,
        expiresAt: grantData.expiresAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(shareRef, {
        inviteCode: pinCode,
        expiresAt: grantData.expiresAt,
        revoked: false,
        label: clampStr(`Accès dossier (${user.email || readerName})`, 150),
        readerName,
        updatedAt: serverTimestamp(),
      });
    }

    const chRef = doc(db, 'chantiers', chantierId);
    await updateDoc(chRef, {
      readerIds: arrayUnion(user.uid),
      updatedAt: serverTimestamp(),
    });

    const chSnap = await getDocFromServer(chRef);
    const knownJournalIds: string[] = Array.isArray(chSnap.data()?.journalIds)
      ? chSnap.data()!.journalIds
      : [];

    if (knownJournalIds.length > 0) {
      for (let i = 0; i < knownJournalIds.length; i += 350) {
        const chunk = knownJournalIds.slice(i, i + 350);
        const batch = writeBatch(db);
        chunk.forEach((jId) => {
          batch.update(doc(db, 'chantiers', chantierId, 'journaux', jId), {
            chantierReaderIds: arrayUnion(user.uid),
            updatedAt: serverTimestamp(),
          });
        });
        try {
          await batch.commit();
        } catch {
          await Promise.all(
            chunk.map((jId) =>
              updateDoc(doc(db, 'chantiers', chantierId, 'journaux', jId), {
                chantierReaderIds: arrayUnion(user.uid),
                updatedAt: serverTimestamp(),
              }).catch(() => {})
            )
          );
        }
      }
    }

    setCachedReaderAccess(user.uid, true);
    return {
      chantierId,
      chantierProjet: String(
        grantData.chantierProjet || grantData.chantierNumero || chantierId
      ),
    };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `chantierShares/${shareId}`
    );
  }
}

export async function deactivateShareInvite(code: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'shareInvites', code), {
      active: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shareInvites/${code}`);
  }
}

export async function importLocalDbToCloud(
  localDb: DB,
  user: User,
  existingIds: Set<string>
): Promise<{ importedChantiers: number; importedJournaux: number }> {
  const ownerName =
    user.displayName || user.email?.split('@')[0] || 'Utilisateur';
  let importedChantiers = 0;
  let importedJournaux = 0;
  const processedChantierIds = new Set<string>();

  for (const ch of localDb.chantiers) {
    const origChId = String(ch.id || '');
    const sanitizedOrigId = sanitizeDocId(origChId);
    if (existingIds.has(sanitizedOrigId)) continue;

    let targetCId = sanitizedOrigId;
    while (processedChantierIds.has(targetCId) || existingIds.has(targetCId)) {
      targetCId = sanitizeDocId(uid());
    }

    let collisionRemapped = targetCId !== sanitizedOrigId;
    let existingServerOwnerId: string | undefined;

    try {
      const serverSnap = await getDocFromServer(doc(db, 'chantiers', targetCId));
      if (serverSnap.exists()) {
        const serverOwner = serverSnap.data()?.ownerId;
        if (
          typeof serverOwner === 'string' &&
          serverOwner &&
          serverOwner !== user.uid &&
          !isAdminEmail(user.email)
        ) {
          targetCId = sanitizeDocId(uid());
          collisionRemapped = true;
        } else {
          existingServerOwnerId =
            typeof serverOwner === 'string' && serverOwner ? serverOwner : user.uid;
        }
      }
    } catch (probeErr) {
      const code = (probeErr as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        targetCId = sanitizeDocId(uid());
        collisionRemapped = true;
      }
    }

    processedChantierIds.add(targetCId);

    const rawChildJournals = localDb.journaux.filter(
      (j) =>
        j.chantierId === origChId ||
        sanitizeDocId(j.chantierId) === sanitizedOrigId
    );

    const seenJIds = new Set<string>();
    const preparedJournals: Journal[] = [];
    for (const j of rawChildJournals) {
      let targetJId = collisionRemapped ? sanitizeDocId(uid()) : sanitizeDocId(j.id);
      while (seenJIds.has(targetJId)) {
        targetJId = sanitizeDocId(uid());
      }
      seenJIds.add(targetJId);
      preparedJournals.push({
        ...j,
        id: targetJId,
        chantierId: targetCId,
        chantierOwnerId: existingServerOwnerId || user.uid,
        authorId: user.uid,
        authorName: j.authorName || ownerName,
        status: j.status === 'completed' ? 'completed' : 'in_progress',
        specialType:
          j.specialType === 'standby' ||
          j.specialType === 'jc' ||
          j.specialType === 'jf' ||
          j.specialType === 'intemperie'
            ? j.specialType
            : '',
        journalNum: Math.max(1, Math.min(99999, Number(j.journalNum) || 1)),
        signatureControleur: null,
        signatureLecteur: null,
      });
    }

    const chantierToSave: Chantier & { journalIds?: string[] } = {
      ...ch,
      id: targetCId,
      ownerId: existingServerOwnerId,
      ownerName,
      visibility: 'private',
      readerIds: [],
      readerEmails: clampEmailList(ch.readerEmails || [], 3),
      delegateEmails: clampEmailList(ch.delegateEmails || [], 3),
      delegateName: clampStr(ch.delegateName || '', 150),
      journalIds: Array.from(seenJIds).slice(0, 1000),
    };

    const savedChantier = await saveChantierCloud(chantierToSave, user);
    importedChantiers += 1;

    if (preparedJournals.length > 0) {
      const mode: 'create' | 'update' =
        collisionRemapped || !existingServerOwnerId ? 'create' : 'update';
      const batchEntries = preparedJournals.map((j) => ({
        journal: {
          ...j,
          chantierOwnerId: savedChantier.ownerId || user.uid,
        },
        mode,
      }));
      await saveJournalsBatchCloud(batchEntries, savedChantier, user);
      importedJournaux += preparedJournals.length;
    }
  }

  return { importedChantiers, importedJournaux };
}
