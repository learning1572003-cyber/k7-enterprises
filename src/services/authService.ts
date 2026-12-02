import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  reload
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  onSnapshot,
  addDoc,
  query,
  where,
  getDocs
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, isLiveFirebase } from './firebase';
import type { AccountAccessState, AccountStatus, UserProfile, UserRole } from '../types/auth';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_.-]{3,30}$/;

export function isLocalDevAuthEnabled(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  return Boolean(import.meta.env && import.meta.env.DEV);
}

/**
 * Normalize UserProfile fields and strip any accidental password properties
 * so credentials are never persisted to Firestore or localStorage.
 */
export function sanitizeUserProfile(raw: Partial<UserProfile> & { password?: unknown; passwordHash?: unknown }): UserProfile {
  const { password: _p, passwordHash: _ph, ...clean } = raw as any;
  const status: AccountStatus =
    clean.status ||
    (clean.isActive === false ? 'SUSPENDED' : 'ACTIVE');

  return {
    id: clean.id || clean.uid || `usr_${Date.now()}`,
    uid: clean.uid || clean.id,
    name: clean.name || 'Unnamed User',
    username: clean.username,
    email: (clean.email || '').trim().toLowerCase(),
    phone: clean.phone || '',
    role: (clean.role as UserRole) || 'retailer',
    status,
    emailVerified: clean.emailVerified ?? (status === 'ACTIVE'),
    isMainAdmin: Boolean(clean.isMainAdmin),
    isDelegate: Boolean(clean.isDelegate),
    delegatedBy: clean.delegatedBy,
    delegatedAt: clean.delegatedAt,
    approvedBy: clean.approvedBy,
    approvedAt: clean.approvedAt,
    rejectedBy: clean.rejectedBy,
    rejectedAt: clean.rejectedAt,
    rejectionReason: clean.rejectionReason,
    businessId: clean.businessId || 'biz_default',
    businessName: clean.businessName || 'K7 Enterprises',
    retailShopName: clean.retailShopName,
    retailerId: clean.retailerId,
    assignedSalesRepId: clean.assignedSalesRepId,
    assignedDeliveryPersonId: clean.assignedDeliveryPersonId,
    address: clean.address,
    city: clean.city,
    pincode: clean.pincode,
    gstin: clean.gstin,
    creditLimit: clean.creditLimit,
    creditDays: clean.creditDays,
    isActive: status === 'ACTIVE' && clean.isActive !== false,
    createdAt: clean.createdAt || new Date().toISOString(),
    lastLoginAt: clean.lastLoginAt
  };
}

export function evaluateAccountAccess(
  user: UserProfile | null | undefined,
  firebaseEmailVerified?: boolean
): AccountAccessState {
  if (!user || user.id === 'usr_guest') {
    return 'UNAUTHENTICATED';
  }

  const verified = firebaseEmailVerified !== undefined ? firebaseEmailVerified : user.emailVerified;
  if (!verified) {
    return 'BLOCKED_UNVERIFIED';
  }

  if (user.status === 'PENDING') {
    return 'BLOCKED_PENDING';
  }
  if (user.status === 'REJECTED') {
    return 'BLOCKED_REJECTED';
  }
  if (user.status === 'SUSPENDED' || !user.isActive) {
    return 'BLOCKED_SUSPENDED';
  }

  return 'ALLOWED';
}

export function isMainAdminUser(actor?: UserProfile | null): boolean {
  if (!actor) return false;
  return (
    actor.status === 'ACTIVE' &&
    actor.isActive &&
    actor.emailVerified &&
    actor.role === 'admin' &&
    actor.isMainAdmin === true
  );
}

export function canApproveUsers(actor?: UserProfile | null): boolean {
  if (!actor) return false;
  if (actor.status !== 'ACTIVE' || !actor.isActive || !actor.emailVerified) {
    return false;
  }
  return actor.isMainAdmin === true || (actor.role === 'admin' && actor.isDelegate === true);
}

export function canManageDelegates(actor?: UserProfile | null): boolean {
  return isMainAdminUser(actor);
}

export function validateRegistrationInput(input: {
  fullName: string;
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  phone?: string;
}): { valid: boolean; message?: string } {
  const fullName = input.fullName.trim();
  const username = input.username.trim().toLowerCase();
  const email = input.email.trim().toLowerCase();

  if (fullName.length < 2) {
    return { valid: false, message: 'Full name must be at least 2 characters.' };
  }
  if (!USERNAME_REGEX.test(username)) {
    return { valid: false, message: 'Username must be 3-30 characters using letters, numbers, dots, hyphens, or underscores.' };
  }
  if (!EMAIL_REGEX.test(email)) {
    return { valid: false, message: 'Please enter a valid email address.' };
  }
  if (!input.password || input.password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Za-z]/.test(input.password) || !/[0-9]/.test(input.password)) {
    return { valid: false, message: 'Password must include both letters and numbers.' };
  }
  if (input.password !== input.confirmPassword) {
    return { valid: false, message: 'Password and confirmation do not match.' };
  }
  if (input.phone && input.phone.trim().length > 0 && input.phone.trim().length < 10) {
    return { valid: false, message: 'Phone number must be at least 10 digits.' };
  }

  return { valid: true };
}

// =========================================================================
// DEV / TEST IN-MEMORY CREDENTIAL VERIFIER (NEVER PERSISTED TO STORAGE)
// =========================================================================
const devCredentialHashes = new Map<string, string>();
let devDefaultsSeeded = false;

async function hashCredential(email: string, password: string): Promise<string> {
  const payload = `k7_dev_salt::${email.trim().toLowerCase()}::${password}`;
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('Web Crypto API is required for dev credential verification.');
}

async function ensureDevDefaultsSeeded(): Promise<void> {
  if (devDefaultsSeeded || !isLocalDevAuthEnabled()) return;
  devDefaultsSeeded = true;
  // Precomputed dev-only salted SHA-256 digests (no plaintext passwords stored in source or storage)
  const defaultDevHashes: Record<string, string> = {
    'admin@k7enterprise.in': '9e14868aeba3a94a9387f942026423a80c42e12c5140ed1af53c286c0a029330',
    'operations@k7enterprise.in': 'e19f6e7723673e3309e6149593dc62c4fbc193364fe7d2720211847806ed441b',
    'sales@k7enterprise.in': '683593a80fac0222bb2090f1309f13ca41c35abe1f1abfb637e7a3079fb3f273',
    'retailer@k7enterprise.in': '629b575ef36a10f206982201a80cbe566f4c0ea5999a983a7abbfcd19dc72c56',
    'delivery@k7enterprise.in': 'bbfb1e3b6d60d06f7eaee971bd6ba5af1e91dffb3eaad986777d9f4c7ad20085'
  };
  for (const [em, digest] of Object.entries(defaultDevHashes)) {
    if (!devCredentialHashes.has(em)) {
      devCredentialHashes.set(em, digest);
    }
  }
}

export async function registerLocalDevCredential(email: string, password: string): Promise<void> {
  if (!isLocalDevAuthEnabled()) return;
  await ensureDevDefaultsSeeded();
  const cleanEmail = email.trim().toLowerCase();
  devCredentialHashes.set(cleanEmail, await hashCredential(cleanEmail, password));
}

export async function verifyLocalDevCredential(email: string, password: string): Promise<boolean> {
  if (!isLocalDevAuthEnabled()) return false;
  await ensureDevDefaultsSeeded();
  const cleanEmail = email.trim().toLowerCase();
  const expected = devCredentialHashes.get(cleanEmail);
  if (!expected) return false;
  const candidate = await hashCredential(cleanEmail, password);
  return candidate === expected;
}

export function clearLocalDevCredentialsForTests(): void {
  devCredentialHashes.clear();
  devDefaultsSeeded = false;
}

// =========================================================================
// FIREBASE AUTH + FIRESTORE USER OPERATIONS
// =========================================================================

export async function firebaseSignIn(email: string, password: string): Promise<{
  success: boolean;
  uid?: string;
  emailVerified?: boolean;
  profile?: UserProfile;
  message?: string;
}> {
  if (!isLiveFirebase || !auth) {
    return { success: false, message: 'Firebase Authentication is not configured.' };
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    await reload(cred.user);

    let profile: UserProfile | undefined;
    if (db) {
      const snap = await getDoc(doc(db, 'users', cred.user.uid));
      if (snap.exists()) {
        profile = sanitizeUserProfile({ ...(snap.data() as Partial<UserProfile>), id: cred.user.uid, uid: cred.user.uid });
        if (cred.user.emailVerified && !profile.emailVerified) {
          await updateDoc(doc(db, 'users', cred.user.uid), { emailVerified: true });
          profile.emailVerified = true;
        }
      }
    }

    return {
      success: true,
      uid: cred.user.uid,
      emailVerified: cred.user.emailVerified,
      profile
    };
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return { success: false, message: 'Invalid email or password.' };
    }
    if (code === 'auth/too-many-requests') {
      return { success: false, message: 'Too many failed login attempts. Please try again later or reset your password.' };
    }
    if (code === 'auth/user-disabled') {
      return { success: false, message: 'This account has been disabled by an administrator.' };
    }
    return { success: false, message: err?.message || 'Firebase authentication failed.' };
  }
}

export async function firebaseRegisterAccount(params: {
  fullName: string;
  username: string;
  email: string;
  password: string;
  phone: string;
  businessId: string;
  businessName: string;
}): Promise<{ success: boolean; profile?: UserProfile; message?: string }> {
  if (!isLiveFirebase || !auth || !db) {
    return { success: false, message: 'Firebase Authentication and Firestore are not configured.' };
  }

  const cleanEmail = params.email.trim().toLowerCase();
  const cleanUsername = params.username.trim().toLowerCase();

  try {
    // Check username uniqueness in Firestore
    const existingUsername = await getDocs(
      query(collection(db, 'users'), where('username', '==', cleanUsername))
    );
    if (!existingUsername.empty) {
      return { success: false, message: `Username "${cleanUsername}" is already taken.` };
    }

    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
    await updateProfile(cred.user, { displayName: params.fullName.trim() });
    await sendEmailVerification(cred.user);

    const now = new Date().toISOString();
    const profile: UserProfile = sanitizeUserProfile({
      id: cred.user.uid,
      uid: cred.user.uid,
      name: params.fullName.trim(),
      username: cleanUsername,
      email: cleanEmail,
      phone: params.phone.trim(),
      role: 'retailer',
      status: 'PENDING',
      emailVerified: false,
      isMainAdmin: false,
      isDelegate: false,
      businessId: params.businessId || 'biz_default',
      businessName: params.businessName || 'K7 Enterprises',
      isActive: false,
      createdAt: now
    });

    await setDoc(doc(db, 'users', cred.user.uid), profile);

    await addDoc(collection(db, 'auditLogs'), {
      timestamp: now,
      userId: cred.user.uid,
      userName: profile.name,
      userRole: profile.role,
      action: 'USER_REGISTERED',
      module: 'AUTH',
      entityId: cred.user.uid,
      entityName: profile.name,
      details: `Registered with username @${cleanUsername}; email verification sent`,
      outcome: 'SUCCESS'
    });

    await addDoc(collection(db, 'notifications'), {
      type: 'AUTH_USER_REGISTERED',
      title: 'New Account Registration',
      message: `${profile.name} (@${cleanUsername}) registered and is awaiting email verification & approval.`,
      timestamp: now,
      isRead: false,
      severity: 'info',
      category: 'AUTH',
      targetRole: 'admin',
      linkToTab: 'users',
      relatedEntityId: cred.user.uid
    });

    return {
      success: true,
      profile,
      message: `Account created. Verification email sent to ${cleanEmail}.`
    };
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'auth/email-already-in-use') {
      return { success: false, message: 'An account with this email address already exists.' };
    }
    if (code === 'auth/weak-password') {
      return { success: false, message: 'Password does not meet security strength requirements.' };
    }
    return { success: false, message: err?.message || 'Registration failed.' };
  }
}

export async function firebaseResendVerification(): Promise<{ success: boolean; message: string }> {
  if (!isLiveFirebase || !auth || !auth.currentUser) {
    return { success: false, message: 'No active Firebase session found to resend verification.' };
  }
  try {
    await reload(auth.currentUser);
    if (auth.currentUser.emailVerified) {
      return { success: true, message: 'Your email is already verified.' };
    }
    await sendEmailVerification(auth.currentUser);
    return { success: true, message: `Verification email re-sent to ${auth.currentUser.email}.` };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to resend verification email.' };
  }
}

export async function firebaseRefreshVerification(): Promise<{
  success: boolean;
  emailVerified: boolean;
  message?: string;
}> {
  if (!isLiveFirebase || !auth || !auth.currentUser) {
    return { success: false, emailVerified: false, message: 'No active Firebase session.' };
  }
  try {
    await reload(auth.currentUser);
    const verified = auth.currentUser.emailVerified;
    if (verified && db) {
      await updateDoc(doc(db, 'users', auth.currentUser.uid), { emailVerified: true });
    }
    return { success: true, emailVerified: verified };
  } catch (err: any) {
    return { success: false, emailVerified: false, message: err?.message || 'Could not refresh verification status.' };
  }
}

export async function firebaseResetPassword(email: string): Promise<{ success: boolean; message: string }> {
  if (!isLiveFirebase || !auth) {
    return { success: false, message: 'Firebase Authentication is not configured.' };
  }
  try {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
    return {
      success: true,
      message: `Password reset email dispatched to ${email.trim().toLowerCase()}. Please check your inbox.`
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to send password reset email.' };
  }
}

export async function firebaseSignOut(): Promise<void> {
  if (isLiveFirebase && auth) {
    await fbSignOut(auth);
  }
}

export async function invokeAdminAccountAction(
  functionName: 'approveUserAccount' | 'rejectUserAccount' | 'suspendOrReactivateUser' | 'setDelegateStatus' | 'assignUserRole',
  payload: Record<string, unknown>
): Promise<{ success: boolean; message?: string }> {
  if (!isLiveFirebase || !functions) {
    return { success: false, message: 'Cloud Functions not connected.' };
  }
  try {
    const fn = httpsCallable(functions, functionName);
    const res = await fn(payload);
    return (res.data as { success: boolean; message?: string }) || { success: true };
  } catch (err: any) {
    return { success: false, message: err?.message || `Backend call ${functionName} failed.` };
  }
}

export function subscribeToFirestoreUser(uid: string, onUpdate: (profile: UserProfile | null) => void): () => void {
  if (!isLiveFirebase || !db) return () => {};
  return onSnapshot(doc(db, 'users', uid), snap => {
    if (!snap.exists()) {
      onUpdate(null);
      return;
    }
    onUpdate(sanitizeUserProfile({ ...(snap.data() as Partial<UserProfile>), id: uid, uid }));
  });
}

export function subscribeToFirestoreUsers(onUpdate: (profiles: UserProfile[]) => void): () => void {
  if (!isLiveFirebase || !db) return () => {};
  return onSnapshot(collection(db, 'users'), snap => {
    const list = snap.docs.map(d => sanitizeUserProfile({ ...(d.data() as Partial<UserProfile>), id: d.id, uid: d.id }));
    onUpdate(list);
  });
}
