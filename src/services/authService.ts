import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  reload,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from 'firebase/auth';
import type { ActionCodeSettings, User as FirebaseUser } from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  onSnapshot,
  addDoc
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, isLiveFirebase } from './firebase';
import type { AccountAccessState, AccountStatus, UserProfile, UserRole } from '../types/auth';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_.-]{3,30}$/;

function devAuthLog(stage: string, details?: Record<string, unknown>) {
  if (typeof window !== 'undefined' && import.meta.env && import.meta.env.DEV) {
    console.info(`[K7 Auth Diagnostic] ${stage}`, details || {});
  }
}

export function isLocalDevAuthEnabled(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  return Boolean(import.meta.env && import.meta.env.DEV);
}

/**
 * Recursively omit properties whose value is `undefined` (and `undefined` array
 * elements) so Firestore writes never fail on unsupported `undefined` values,
 * while preserving explicit `null`, `false`, `0`, and empty strings.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date) {
    return value;
  }

  if (Array.isArray(value)) {
    return value
      .filter(item => item !== undefined)
      .map(item => stripUndefinedDeep(item)) as unknown as T;
  }

  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val === undefined) continue;
    cleaned[key] = stripUndefinedDeep(val);
  }
  return cleaned as T;
}

/**
 * Normalize UserProfile fields and strip any accidental password properties
 * or `undefined` values so credentials are never persisted and Firestore writes succeed.
 */
export function sanitizeUserProfile(raw: Partial<UserProfile> & { password?: unknown; passwordHash?: unknown }): UserProfile {
  const { password: _p, passwordHash: _ph, ...clean } = raw as any;
  const status: AccountStatus =
    clean.status ||
    (clean.isActive === false ? 'SUSPENDED' : 'ACTIVE');

  return stripUndefinedDeep({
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
  } as UserProfile);
}

/**
 * Build a strictly unprivileged PENDING retailer profile for self-registration
 * and orphaned-Auth-account profile recovery.
 */
export function buildPendingRegistrationProfile(params: {
  uid: string;
  fullName: string;
  username?: string;
  email: string;
  phone?: string;
  businessId?: string;
  businessName?: string;
  emailVerified?: boolean;
  createdAt?: string;
}): UserProfile {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanUsername = params.username?.trim().toLowerCase();
  const displayName = params.fullName.trim() || cleanEmail.split('@')[0] || 'Pending User';

  return sanitizeUserProfile({
    id: params.uid,
    uid: params.uid,
    name: displayName,
    username: cleanUsername || undefined,
    email: cleanEmail,
    phone: (params.phone || '').trim(),
    role: 'retailer',
    status: 'PENDING',
    emailVerified: Boolean(params.emailVerified),
    isMainAdmin: false,
    isDelegate: false,
    businessId: params.businessId || 'biz_default',
    businessName: params.businessName || 'K7 Enterprises',
    isActive: false,
    createdAt: params.createdAt || new Date().toISOString()
  });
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

export function buildVerificationActionCodeSettings(): ActionCodeSettings | undefined {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return undefined;
  }
  return {
    url: `${window.location.origin}/`,
    handleCodeInApp: false
  };
}

export async function dispatchVerificationEmail(fbUser: FirebaseUser): Promise<{
  sent: boolean;
  errorCode?: string;
  message: string;
}> {
  const actionCodeSettings = buildVerificationActionCodeSettings();
  try {
    if (actionCodeSettings) {
      await sendEmailVerification(fbUser, actionCodeSettings);
    } else {
      await sendEmailVerification(fbUser);
    }
    devAuthLog('verification_email_sent', { uid: fbUser.uid, continueUrl: actionCodeSettings?.url || 'default' });
    return {
      sent: true,
      message: `Verification email sent to ${fbUser.email}. Please check your inbox and spam folder.`
    };
  } catch (err: any) {
    const code = err?.code || 'unknown';
    devAuthLog('verification_email_error', { uid: fbUser.uid, code });

    // If the current preview/host domain isn't whitelisted in Firebase Authorized Domains yet, retry with Firebase's default handler URL
    if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
      try {
        await sendEmailVerification(fbUser);
        devAuthLog('verification_email_sent_fallback', { uid: fbUser.uid });
        return {
          sent: true,
          message: `Verification email sent to ${fbUser.email}. Please check your inbox and spam folder.`
        };
      } catch (fallbackErr: any) {
        const fbCode = fallbackErr?.code || code;
        devAuthLog('verification_email_fallback_failed', { uid: fbUser.uid, code: fbCode });
        return {
          sent: false,
          errorCode: fbCode,
          message: mapVerificationDeliveryError(fbCode, fallbackErr?.message)
        };
      }
    }

    return {
      sent: false,
      errorCode: code,
      message: mapVerificationDeliveryError(code, err?.message)
    };
  }
}

function mapVerificationDeliveryError(code: string, rawMessage?: string): string {
  if (code === 'auth/too-many-requests') {
    return 'Too many verification email requests. Please wait a few minutes before requesting another email.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while sending the verification email. Check your internet connection and click Resend Verification Email.';
  }
  if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
    return 'Verification redirect domain is not authorized in Firebase Console (Authentication -> Settings -> Authorized domains).';
  }
  return rawMessage || 'Could not deliver the verification email. Please use Resend Verification Email to try again.';
}

export async function firebaseSignIn(
  email: string,
  password: string,
  rememberMe = false
): Promise<{
  success: boolean;
  uid?: string;
  emailVerified?: boolean;
  profile?: UserProfile;
  message?: string;
}> {
  if (!isLiveFirebase || !auth) {
    return { success: false, message: 'Firebase Authentication is not configured.' };
  }

  const cleanEmail = email.trim().toLowerCase();
  if (!EMAIL_REGEX.test(cleanEmail)) {
    return { success: false, message: 'Please sign in using your registered email address.' };
  }

  try {
    await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    await reload(cred.user);
    devAuthLog('firebase_sign_in_ok', {
      uid: cred.user.uid,
      emailVerified: cred.user.emailVerified,
      persistence: rememberMe ? 'local' : 'session'
    });

    let profile: UserProfile | undefined;
    if (db) {
      const snap = await getDoc(doc(db, 'users', cred.user.uid));
      if (snap.exists()) {
        profile = sanitizeUserProfile({ ...(snap.data() as Partial<UserProfile>), id: cred.user.uid, uid: cred.user.uid });
        if (cred.user.emailVerified && !profile.emailVerified) {
          try {
            await updateDoc(doc(db, 'users', cred.user.uid), { emailVerified: true });
            profile.emailVerified = true;
          } catch (syncErr: any) {
            devAuthLog('email_verified_sync_warning', { code: syncErr?.code || 'unknown' });
          }
        }
      } else {
        // Recover missing Firestore profile for previously created Firebase Auth accounts
        // strictly as an unprivileged PENDING retailer (never grants admin/delegate privileges).
        profile = await recoverMissingFirestoreProfile({
          fbUser: cred.user,
          email: cleanEmail
        });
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
    devAuthLog('firebase_sign_in_failed', { code });
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return { success: false, message: 'Invalid email or password.' };
    }
    if (code === 'auth/configuration-not-found' || code === 'auth/operation-not-allowed') {
      return { success: false, message: 'Firebase Email/Password authentication is not configured for this project.' };
    }
    if (code === 'auth/too-many-requests') {
      return { success: false, message: 'Too many failed login attempts. Please try again later or reset your password.' };
    }
    if (code === 'auth/user-disabled') {
      return { success: false, message: 'This account has been disabled by an administrator.' };
    }
    if (code === 'auth/network-request-failed') {
      return { success: false, message: 'Network error while connecting to Firebase Authentication.' };
    }
    return { success: false, message: err?.message || 'Firebase authentication failed.' };
  }
}

async function recoverMissingFirestoreProfile(params: {
  fbUser: FirebaseUser;
  email: string;
  fullName?: string;
  username?: string;
  phone?: string;
  businessId?: string;
  businessName?: string;
}): Promise<UserProfile> {
  const now = new Date().toISOString();
  const profile = buildPendingRegistrationProfile({
    uid: params.fbUser.uid,
    fullName: params.fullName || params.fbUser.displayName || '',
    username: params.username,
    email: params.fbUser.email || params.email,
    phone: params.phone,
    businessId: params.businessId,
    businessName: params.businessName,
    emailVerified: params.fbUser.emailVerified,
    createdAt: now
  });

  if (!db) return profile;

  await setDoc(doc(db, 'users', params.fbUser.uid), profile);
  devAuthLog('firestore_user_profile_recovered', { uid: params.fbUser.uid });

  try {
    await Promise.all([
      addDoc(collection(db, 'auditLogs'), {
        timestamp: now,
        userId: params.fbUser.uid,
        userName: profile.name,
        userRole: profile.role,
        action: 'USER_PROFILE_RECOVERED',
        module: 'AUTH',
        entityId: params.fbUser.uid,
        entityName: profile.name,
        details: 'Recovered missing Firestore profile with default PENDING retailer status',
        outcome: 'SUCCESS'
      }),
      addDoc(collection(db, 'notifications'), {
        type: 'AUTH_USER_REGISTERED',
        title: 'Account Profile Recovered (Pending Approval)',
        message: `${profile.name} (${profile.email}) completed profile initialization and is awaiting approval.`,
        timestamp: now,
        isRead: false,
        severity: 'info',
        category: 'AUTH',
        targetRole: 'admin',
        linkToTab: 'users',
        relatedEntityId: params.fbUser.uid
      })
    ]);
  } catch (auxErr: any) {
    devAuthLog('aux_recovery_audit_warning', { code: auxErr?.code || 'unknown' });
  }

  return profile;
}

export async function firebaseRegisterAccount(params: {
  fullName: string;
  username: string;
  email: string;
  password: string;
  phone: string;
  businessId: string;
  businessName: string;
}): Promise<{
  success: boolean;
  verificationSent?: boolean;
  verificationError?: string;
  profile?: UserProfile;
  message?: string;
}> {
  if (!isLiveFirebase || !auth || !db) {
    devAuthLog('firebase_register_not_configured', { isLiveFirebase, hasAuth: Boolean(auth), hasDb: Boolean(db) });
    return { success: false, message: 'Firebase Authentication and Firestore are not configured.' };
  }

  const cleanEmail = params.email.trim().toLowerCase();
  const cleanUsername = params.username.trim().toLowerCase();

  try {
    // Keep newly registered unverified accounts in session persistence until verified & approved
    await setPersistence(auth, browserSessionPersistence);

    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
    devAuthLog('firebase_auth_user_created', { uid: cred.user.uid });

    try {
      await updateProfile(cred.user, { displayName: params.fullName.trim() });
    } catch (profileErr: any) {
      devAuthLog('update_profile_warning', { code: profileErr?.code || 'unknown' });
    }

    const now = new Date().toISOString();
    const profile: UserProfile = buildPendingRegistrationProfile({
      uid: cred.user.uid,
      fullName: params.fullName,
      username: cleanUsername,
      email: cleanEmail,
      phone: params.phone,
      businessId: params.businessId,
      businessName: params.businessName,
      emailVerified: false,
      createdAt: now
    });

    await setDoc(doc(db, 'users', cred.user.uid), profile);
    devAuthLog('firestore_user_profile_created', { uid: cred.user.uid });

    // Send verification email with isolated error reporting (never leaves account in broken limbo)
    const verifyResult = await dispatchVerificationEmail(cred.user);

    // Auxiliary audit & admin notification writes must not block registration/verification flow
    try {
      await Promise.all([
        addDoc(collection(db, 'auditLogs'), {
          timestamp: now,
          userId: cred.user.uid,
          userName: profile.name,
          userRole: profile.role,
          action: 'USER_REGISTERED',
          module: 'AUTH',
          entityId: cred.user.uid,
          entityName: profile.name,
          details: verifyResult.sent
            ? `Registered with username @${cleanUsername}; verification email dispatched`
            : `Registered with username @${cleanUsername}; verification email delivery failed (${verifyResult.errorCode || 'unknown'})`,
          outcome: verifyResult.sent ? 'SUCCESS' : 'FAILURE'
        }),
        addDoc(collection(db, 'notifications'), {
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
        })
      ]);
    } catch (auxErr: any) {
      devAuthLog('aux_audit_notification_warning', { code: auxErr?.code || 'unknown' });
    }

    return {
      success: true,
      verificationSent: verifyResult.sent,
      verificationError: verifyResult.sent ? undefined : verifyResult.message,
      profile,
      message: verifyResult.message
    };
  } catch (err: any) {
    const code = err?.code || '';
    devAuthLog('firebase_register_failed', { code });
    if (code === 'auth/email-already-in-use') {
      // Check whether this is an orphaned Auth account missing its Firestore profile
      try {
        await setPersistence(auth, browserSessionPersistence);
        const existingCred = await signInWithEmailAndPassword(auth, cleanEmail, params.password);
        await reload(existingCred.user);
        const existingSnap = await getDoc(doc(db, 'users', existingCred.user.uid));
        if (!existingSnap.exists()) {
          if (params.fullName.trim() && !existingCred.user.displayName) {
            try {
              await updateProfile(existingCred.user, { displayName: params.fullName.trim() });
            } catch {
              // Best-effort profile update
            }
          }
          const recoveredProfile = await recoverMissingFirestoreProfile({
            fbUser: existingCred.user,
            email: cleanEmail,
            fullName: params.fullName,
            username: cleanUsername,
            phone: params.phone,
            businessId: params.businessId,
            businessName: params.businessName
          });
          const verifyResult = existingCred.user.emailVerified
            ? { sent: true, message: 'Profile recovered. Email is already verified and awaiting administrator approval.' }
            : await dispatchVerificationEmail(existingCred.user);

          return {
            success: true,
            verificationSent: verifyResult.sent,
            verificationError: verifyResult.sent ? undefined : verifyResult.message,
            profile: recoveredProfile,
            message: verifyResult.message
          };
        }
      } catch {
        // Fall through to standard duplicate-account message (never leak account state or bypass password)
      }
      return {
        success: false,
        message: 'An account with this email address already exists. Sign in to check your status or resend your verification email.'
      };
    }
    if (code === 'auth/configuration-not-found' || code === 'auth/operation-not-allowed') {
      return { success: false, message: 'Firebase Email/Password authentication is not configured for this project.' };
    }
    if (code === 'auth/weak-password') {
      return { success: false, message: 'Password does not meet security strength requirements.' };
    }
    if (code === 'auth/invalid-email') {
      return { success: false, message: 'Please provide a valid email address.' };
    }
    if (code === 'auth/network-request-failed') {
      return { success: false, message: 'Network error during registration. Please check your connection and try again.' };
    }
    return { success: false, message: err?.message || 'Registration failed.' };
  }
}

export async function firebaseResendVerification(): Promise<{ success: boolean; alreadyVerified?: boolean; message: string }> {
  if (!isLiveFirebase || !auth || !auth.currentUser) {
    return { success: false, message: 'No active Firebase session found. Please sign in to resend the verification email.' };
  }
  try {
    await reload(auth.currentUser);
    if (auth.currentUser.emailVerified) {
      if (db) {
        try {
          await updateDoc(doc(db, 'users', auth.currentUser.uid), { emailVerified: true });
        } catch {
          // Best-effort sync
        }
      }
      return {
        success: true,
        alreadyVerified: true,
        message: 'Your email address is already verified. Refreshing your account status...'
      };
    }
    const result = await dispatchVerificationEmail(auth.currentUser);
    return { success: result.sent, message: result.message };
  } catch (err: any) {
    const code = err?.code || '';
    devAuthLog('firebase_resend_failed', { code });
    return { success: false, message: mapVerificationDeliveryError(code, err?.message) };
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
    devAuthLog('firebase_refresh_verification', { uid: auth.currentUser.uid, emailVerified: verified });
    if (verified && db) {
      await updateDoc(doc(db, 'users', auth.currentUser.uid), { emailVerified: true });
    }
    return { success: true, emailVerified: verified };
  } catch (err: any) {
    const code = err?.code || '';
    devAuthLog('firebase_refresh_failed', { code });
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

export function isFunctionUnavailableError(errorCode?: string, message?: string): boolean {
  const code = (errorCode || '').toLowerCase();
  const msg = (message || '').toLowerCase();
  return (
    code.includes('not-found') ||
    code.includes('unavailable') ||
    code.includes('unimplemented') ||
    code.includes('internal') ||
    msg.includes('internal') ||
    msg.includes('[0]') ||
    msg.includes('[404]') ||
    msg.includes('cors') ||
    msg.includes('failed to fetch') ||
    msg.includes('not found')
  );
}

export function mapCallableFunctionError(
  functionName: string,
  errorCode?: string,
  rawMessage?: string
): string {
  const code = (errorCode || '').toLowerCase();
  if (isFunctionUnavailableError(errorCode, rawMessage)) {
    return `Cloud Function "${functionName}" is not deployed or unreachable on k7-enterprise (us-central1).`;
  }
  if (code.includes('permission-denied')) {
    return 'Permission denied. Please sign out and sign back in to refresh your administrator claims.';
  }
  if (code.includes('unauthenticated')) {
    return 'Your session has expired. Please sign in again.';
  }
  return rawMessage || `Backend call ${functionName} failed.`;
}

export async function invokeAdminAccountAction(
  functionName:
    | 'approveUserAccount'
    | 'rejectUserAccount'
    | 'suspendOrReactivateUser'
    | 'setDelegateStatus'
    | 'assignUserRole'
    | 'deleteUserAccount',
  payload: Record<string, unknown>
): Promise<{ success: boolean; message?: string; errorCode?: string }> {
  if (!isLiveFirebase || !functions) {
    return { success: false, errorCode: 'functions/not-configured', message: 'Cloud Functions not connected.' };
  }
  try {
    const fn = httpsCallable(functions, functionName);
    const res = await fn(payload);
    return (res.data as { success: boolean; message?: string }) || { success: true };
  } catch (err: any) {
    const errorCode = String(err?.code || '');
    const rawMessage = String(err?.message || '');
    devAuthLog('callable_function_error', { functionName, errorCode, rawMessage });
    return {
      success: false,
      errorCode,
      message: mapCallableFunctionError(functionName, errorCode, rawMessage)
    };
  }
}

async function writeGovernanceAuditAndNotification(params: {
  actor: UserProfile;
  action: string;
  targetId: string;
  targetName: string;
  details: string;
  notifType: string;
  notifTitle: string;
  notifMessage: string;
  severity?: 'info' | 'warning' | 'success' | 'error';
}): Promise<void> {
  if (!db) return;
  const now = new Date().toISOString();
  try {
    await Promise.all([
      addDoc(collection(db, 'auditLogs'), {
        timestamp: now,
        userId: params.actor.id,
        userName: params.actor.name,
        userRole: params.actor.role,
        action: params.action,
        module: 'AUTH',
        entityId: params.targetId,
        entityName: params.targetName,
        details: params.details,
        outcome: 'SUCCESS'
      }),
      addDoc(collection(db, 'notifications'), {
        type: params.notifType,
        title: params.notifTitle,
        message: params.notifMessage,
        timestamp: now,
        isRead: false,
        severity: params.severity || 'info',
        category: 'AUTH',
        targetRole: 'admin',
        linkToTab: 'users',
        relatedEntityId: params.targetId
      })
    ]);
  } catch (err: any) {
    devAuthLog('governance_audit_warning', { code: err?.code || 'unknown' });
  }
}

export async function firebaseApproveUser(
  targetUserId: string,
  assignedRole: UserRole,
  actor: UserProfile
): Promise<{ success: boolean; message?: string }> {
  if (!canApproveUsers(actor)) {
    return { success: false, message: 'Only the Main Administrator or an authorized delegate can approve accounts.' };
  }
  if (targetUserId === actor.id) {
    return { success: false, message: 'Users cannot approve their own account.' };
  }
  if (assignedRole === 'admin' && !isMainAdminUser(actor)) {
    return { success: false, message: 'Only the Main Administrator can assign the Administrator role.' };
  }

  const cfRes = await invokeAdminAccountAction('approveUserAccount', { targetUserId, assignedRole });
  if (cfRes.success || !isFunctionUnavailableError(cfRes.errorCode, cfRes.message) || !db) {
    return cfRes;
  }

  // Fallback to Firestore governance authorized by firestore.rules when Cloud Functions are not deployed
  try {
    const targetRef = doc(db, 'users', targetUserId);
    const snap = await getDoc(targetRef);
    if (!snap.exists()) {
      return { success: false, message: 'Target user profile not found in Firestore.' };
    }
    const targetData = snap.data() as Partial<UserProfile>;
    if (!targetData.emailVerified) {
      return { success: false, message: 'Email verification is required before an administrator can approve this account.' };
    }
    if (targetData.isMainAdmin && !isMainAdminUser(actor)) {
      return { success: false, message: 'Delegates cannot modify the Main Administrator account.' };
    }

    const now = new Date().toISOString();
    await updateDoc(targetRef, {
      role: assignedRole,
      status: 'ACTIVE',
      isActive: true,
      approvedBy: actor.id,
      approvedAt: now,
      rejectedBy: null,
      rejectedAt: null,
      rejectionReason: null
    });

    const targetName = String(targetData.name || targetData.email || targetUserId);
    await writeGovernanceAuditAndNotification({
      actor,
      action: 'APPROVE_USER',
      targetId: targetUserId,
      targetName,
      details: `Approved account with role ${assignedRole.toUpperCase()}`,
      notifType: 'AUTH_USER_APPROVED',
      notifTitle: 'Account Approved',
      notifMessage: `${targetName} was approved as ${assignedRole.toUpperCase()} by ${actor.name}.`,
      severity: 'success'
    });

    return { success: true, message: `Approved ${targetName} as ${assignedRole}.` };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to approve user in Firestore.' };
  }
}

export async function firebaseRejectUser(
  targetUserId: string,
  reason: string,
  actor: UserProfile
): Promise<{ success: boolean; message?: string }> {
  if (!canApproveUsers(actor)) {
    return { success: false, message: 'Only the Main Administrator or an authorized delegate can reject accounts.' };
  }
  if (targetUserId === actor.id) {
    return { success: false, message: 'You cannot reject your own account.' };
  }

  const cfRes = await invokeAdminAccountAction('rejectUserAccount', { targetUserId, reason });
  if (cfRes.success || !isFunctionUnavailableError(cfRes.errorCode, cfRes.message) || !db) {
    return cfRes;
  }

  try {
    const targetRef = doc(db, 'users', targetUserId);
    const snap = await getDoc(targetRef);
    if (!snap.exists()) {
      return { success: false, message: 'Target user profile not found.' };
    }
    const targetData = snap.data() as Partial<UserProfile>;
    if (targetData.isMainAdmin) {
      return { success: false, message: 'Cannot reject the Main Administrator account.' };
    }

    const now = new Date().toISOString();
    const cleanReason = reason.trim() || 'Registration declined by administrator';
    await updateDoc(targetRef, {
      status: 'REJECTED',
      isActive: false,
      isDelegate: false,
      rejectedBy: actor.id,
      rejectedAt: now,
      rejectionReason: cleanReason
    });

    const targetName = String(targetData.name || targetData.email || targetUserId);
    await writeGovernanceAuditAndNotification({
      actor,
      action: 'REJECT_USER',
      targetId: targetUserId,
      targetName,
      details: `Rejected account: ${cleanReason}`,
      notifType: 'AUTH_USER_REJECTED',
      notifTitle: 'Account Registration Rejected',
      notifMessage: `${targetName}'s registration was rejected by ${actor.name}.`,
      severity: 'warning'
    });

    return { success: true, message: `Rejected ${targetName}.` };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to reject user in Firestore.' };
  }
}

export async function firebaseSuspendOrReactivateUser(
  targetUserId: string,
  suspend: boolean,
  actor: UserProfile
): Promise<{ success: boolean; message?: string }> {
  if (!canApproveUsers(actor)) {
    return { success: false, message: 'Only the Main Administrator or an authorized delegate can change account status.' };
  }
  if (targetUserId === actor.id) {
    return { success: false, message: 'Users cannot suspend or deactivate their own account.' };
  }

  const cfRes = await invokeAdminAccountAction('suspendOrReactivateUser', { targetUserId, suspend });
  if (cfRes.success || !isFunctionUnavailableError(cfRes.errorCode, cfRes.message) || !db) {
    return cfRes;
  }

  try {
    const targetRef = doc(db, 'users', targetUserId);
    const snap = await getDoc(targetRef);
    if (!snap.exists()) {
      return { success: false, message: 'Target user profile not found.' };
    }
    const targetData = snap.data() as Partial<UserProfile>;
    if (targetData.isMainAdmin) {
      return { success: false, message: 'Cannot suspend the Main Administrator account.' };
    }

    const nextStatus: AccountStatus = suspend ? 'SUSPENDED' : 'ACTIVE';
    if (!suspend && !targetData.emailVerified) {
      return { success: false, message: 'Email verification is required before activating this account.' };
    }

    await updateDoc(targetRef, {
      status: nextStatus,
      isActive: !suspend
    });

    const targetName = String(targetData.name || targetData.email || targetUserId);
    await writeGovernanceAuditAndNotification({
      actor,
      action: suspend ? 'SUSPEND_USER' : 'ACTIVATE_USER',
      targetId: targetUserId,
      targetName,
      details: `Account status changed to ${nextStatus}`,
      notifType: suspend ? 'AUTH_USER_SUSPENDED' : 'AUTH_USER_ACTIVATED',
      notifTitle: suspend ? 'Account Suspended' : 'Account Reactivated',
      notifMessage: `${targetName} was ${suspend ? 'suspended' : 'reactivated'} by ${actor.name}.`,
      severity: suspend ? 'warning' : 'info'
    });

    return { success: true, message: `Account ${suspend ? 'suspended' : 'reactivated'}.` };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to update account status.' };
  }
}

export async function firebaseSetDelegateStatus(
  targetUserId: string,
  isDelegate: boolean,
  actor: UserProfile
): Promise<{ success: boolean; message?: string }> {
  if (!isMainAdminUser(actor)) {
    return { success: false, message: 'Only the Main Administrator can appoint or revoke delegates.' };
  }
  if (targetUserId === actor.id) {
    return { success: false, message: 'Main Administrator cannot modify their own delegate status.' };
  }

  const cfRes = await invokeAdminAccountAction('setDelegateStatus', { targetUserId, isDelegate });
  if (cfRes.success || !isFunctionUnavailableError(cfRes.errorCode, cfRes.message) || !db) {
    return cfRes;
  }

  try {
    const targetRef = doc(db, 'users', targetUserId);
    const snap = await getDoc(targetRef);
    if (!snap.exists()) {
      return { success: false, message: 'Target user profile not found.' };
    }
    const targetData = snap.data() as Partial<UserProfile>;
    if (targetData.isMainAdmin) {
      return { success: false, message: 'Cannot modify delegate status on the Main Administrator.' };
    }
    if (isDelegate && (targetData.status !== 'ACTIVE' || !targetData.isActive || !targetData.emailVerified)) {
      return { success: false, message: 'Only verified active accounts can be appointed as delegates.' };
    }

    const nextRole: UserRole = isDelegate ? 'admin' : (targetData.role === 'admin' ? 'distributor' : (targetData.role || 'retailer'));
    const now = new Date().toISOString();
    await updateDoc(targetRef, {
      role: nextRole,
      isDelegate,
      delegatedBy: isDelegate ? actor.id : null,
      delegatedAt: isDelegate ? now : null
    });

    const targetName = String(targetData.name || targetData.email || targetUserId);
    await writeGovernanceAuditAndNotification({
      actor,
      action: isDelegate ? 'GRANT_DELEGATE' : 'REVOKE_DELEGATE',
      targetId: targetUserId,
      targetName,
      details: isDelegate ? 'Appointed as Authorized Delegate' : 'Revoked Authorized Delegate privileges',
      notifType: isDelegate ? 'AUTH_DELEGATE_GRANTED' : 'AUTH_DELEGATE_REVOKED',
      notifTitle: isDelegate ? 'Authorized Delegate Appointed' : 'Delegate Access Revoked',
      notifMessage: `${targetName} ${isDelegate ? 'appointed as delegate' : 'had delegate privileges revoked'} by Main Admin ${actor.name}.`,
      severity: 'warning'
    });

    return { success: true, message: isDelegate ? 'Delegate appointed.' : 'Delegate revoked.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to update delegate status.' };
  }
}

export async function firebaseAssignUserRole(
  targetUserId: string,
  newRole: UserRole,
  actor: UserProfile
): Promise<{ success: boolean; message?: string }> {
  if (!canApproveUsers(actor)) {
    return { success: false, message: 'Only the Main Administrator or an authorized delegate can change roles.' };
  }
  if (targetUserId === actor.id) {
    return { success: false, message: 'Users cannot modify their own designated role.' };
  }
  if (newRole === 'admin' && !isMainAdminUser(actor)) {
    return { success: false, message: 'Only the Main Administrator can assign the Administrator role.' };
  }

  const cfRes = await invokeAdminAccountAction('assignUserRole', { targetUserId, newRole });
  if (cfRes.success || !isFunctionUnavailableError(cfRes.errorCode, cfRes.message) || !db) {
    return cfRes;
  }

  try {
    const targetRef = doc(db, 'users', targetUserId);
    const snap = await getDoc(targetRef);
    if (!snap.exists()) {
      return { success: false, message: 'Target user profile not found.' };
    }
    const targetData = snap.data() as Partial<UserProfile>;
    if (targetData.isMainAdmin) {
      return { success: false, message: 'Cannot modify the Main Administrator designated role.' };
    }

    await updateDoc(targetRef, { role: newRole });

    const targetName = String(targetData.name || targetData.email || targetUserId);
    await writeGovernanceAuditAndNotification({
      actor,
      action: 'CHANGE_ROLE',
      targetId: targetUserId,
      targetName,
      details: `Designated role changed from ${targetData.role || 'unknown'} to ${newRole}`,
      notifType: 'AUTH_ROLE_CHANGED',
      notifTitle: 'Role Assignment Updated',
      notifMessage: `${targetName}'s designated role changed to ${newRole.toUpperCase()} by ${actor.name}.`,
      severity: 'warning'
    });

    return { success: true, message: `Updated ${targetName}'s role to ${newRole}.` };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to update designated role in Firestore.' };
  }
}

export async function firebaseDeleteUserAccount(
  targetUserId: string,
  actor: UserProfile
): Promise<{ success: boolean; message?: string }> {
  if (!canApproveUsers(actor)) {
    return { success: false, message: 'Only the Main Administrator or an authorized delegate can delete accounts.' };
  }
  if (targetUserId === actor.id) {
    return { success: false, message: 'Users cannot delete their own account.' };
  }

  if (db) {
    try {
      const snap = await getDoc(doc(db, 'users', targetUserId));
      if (snap.exists()) {
        const targetData = snap.data() as Partial<UserProfile>;
        if (targetData.isMainAdmin) {
          return { success: false, message: 'The Main Administrator account cannot be deleted.' };
        }
        if (!isMainAdminUser(actor) && (targetData.role === 'admin' || targetData.isDelegate)) {
          return { success: false, message: 'Only the Main Administrator can delete administrator or delegate accounts.' };
        }
      }
    } catch (err: any) {
      return { success: false, message: err?.message || 'Unable to verify target user permissions before deletion.' };
    }
  }

  const cfRes = await invokeAdminAccountAction('deleteUserAccount', { targetUserId });
  if (cfRes.success) {
    return cfRes;
  }

  if (isFunctionUnavailableError(cfRes.errorCode, cfRes.message)) {
    return {
      success: false,
      message:
        'Deleting a Firebase Authentication account requires the deleteUserAccount Cloud Function to be deployed on k7-enterprise (Firebase Admin SDK).'
    };
  }

  return cfRes;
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
