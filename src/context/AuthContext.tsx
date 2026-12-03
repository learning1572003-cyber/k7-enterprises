import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { AccountAccessState, UserProfile, UserRole } from '../types/auth';
import { dataService } from '../services/dataService';
import { auth, isLiveFirebase } from '../services/firebase';
import {
  canApproveUsers,
  canManageDelegates,
  evaluateAccountAccess,
  firebaseApproveUser,
  firebaseAssignUserRole,
  firebaseDeleteUserAccount,
  firebaseRefreshVerification,
  firebaseRegisterAccount,
  firebaseRejectUser,
  firebaseResendVerification,
  firebaseResetPassword,
  firebaseSetDelegateStatus,
  firebaseSignIn,
  firebaseSignOut,
  firebaseSuspendOrReactivateUser,
  isLocalDevAuthEnabled,
  isMainAdminUser,
  registerLocalDevCredential,
  sanitizeUserProfile,
  subscribeToFirestoreUser,
  subscribeToFirestoreUsers,
  validateRegistrationInput,
  verifyLocalDevCredential
} from '../services/authService';
import { onAuthStateChanged } from 'firebase/auth';

interface RegisterPayload {
  fullName: string;
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  phone: string;
}

interface AuthContextType {
  currentUser: UserProfile;
  activeRole: UserRole;
  isAuthenticated: boolean;
  isLoading: boolean;
  accessState: AccountAccessState;
  verificationNotice: { type: 'success' | 'error'; message: string } | null;
  clearVerificationNotice: () => void;
  login: (identifier: string, password: string, rememberMe?: boolean) => Promise<{ success: boolean; message?: string }>;
  register: (payload: RegisterPayload) => Promise<{ success: boolean; verificationSent?: boolean; message?: string }>;
  resendVerificationEmail: () => Promise<{ success: boolean; alreadyVerified?: boolean; message: string }>;
  refreshVerificationStatus: () => Promise<{ success: boolean; verified: boolean; message?: string }>;
  logout: () => Promise<void>;
  forgotPassword: (email: string) => Promise<{ success: boolean; message?: string }>;
  switchRole: (role: UserRole) => void;
  approveUser: (userId: string, role: UserRole) => Promise<{ success: boolean; message?: string }>;
  rejectUser: (userId: string, reason: string) => Promise<{ success: boolean; message?: string }>;
  assignUserRole: (userId: string, newRole: UserRole) => Promise<{ success: boolean; message?: string }>;
  toggleUserActive: (userId: string, nextActive: boolean) => Promise<{ success: boolean; message?: string }>;
  setDelegateStatus: (userId: string, isDelegate: boolean) => Promise<{ success: boolean; message?: string }>;
  deleteUser: (userId: string) => Promise<{ success: boolean; message?: string }>;
  allUsers: UserProfile[];
  updateCurrentUserProfile: (data: Partial<UserProfile>) => { success: boolean; message?: string };
  isAdmin: boolean;
  isMainAdmin: boolean;
  isDelegate: boolean;
  canApproveAccounts: boolean;
  isOperations: boolean;
  isSalesRep: boolean;
  isRetailer: boolean;
  isDelivery: boolean;
  isDevTestMode: boolean;
  isFirebaseConnected: boolean;
}

const K_SESSION_KEY = 'k7_auth_session';

const GUEST_USER: UserProfile = {
  id: 'usr_guest',
  name: 'Unauthenticated User',
  email: '',
  phone: '',
  role: 'retailer',
  status: 'PENDING',
  emailVerified: false,
  businessId: 'biz_default',
  businessName: 'K7 Enterprises',
  isActive: false,
  createdAt: new Date(0).toISOString()
};

function clearPersistedSession() {
  try {
    localStorage.removeItem(K_SESSION_KEY);
    sessionStorage.removeItem(K_SESSION_KEY);
  } catch {
    // Ignore storage access error
  }
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isDevTestMode = Boolean(import.meta.env.DEV);

  const [users, setUsers] = useState<UserProfile[]>(() => dataService.getUsers());
  // Never auto-restore dev/demo accounts on startup; only live Firebase Auth restores legitimate sessions
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    if (!isLiveFirebase) {
      clearPersistedSession();
    }
    return null;
  });
  const [firebaseProfile, setFirebaseProfile] = useState<UserProfile | null>(null);
  const [firebaseEmailVerified, setFirebaseEmailVerified] = useState<boolean | undefined>(undefined);
  const [verificationNotice, setVerificationNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(() => isLiveFirebase);

  // Subscribe to local dataService user changes
  useEffect(() => {
    const unsub = dataService.subscribe('k7_users', () => {
      const latestUsers = dataService.getUsers();
      setUsers(latestUsers);
      if (!isLiveFirebase && currentUserId && !latestUsers.some(u => u.id === currentUserId)) {
        clearPersistedSession();
        setIsAuthenticated(false);
        setCurrentUserId(null);
      }
    });
    return () => unsub();
  }, [currentUserId]);

  // Subscribe to Firebase Auth state and real-time Firestore user profile
  useEffect(() => {
    if (!isLiveFirebase || !auth) return;

    let unsubUserDoc: (() => void) | null = null;
    let unsubAllUsers: (() => void) | null = null;
    let hadProfileForUid: string | null = null;
    let lastClaimsKey: string | null = null;

    const unsubAuth = onAuthStateChanged(auth, fbUser => {
      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = null;
      }
      if (unsubAllUsers) {
        unsubAllUsers();
        unsubAllUsers = null;
      }
      hadProfileForUid = null;
      lastClaimsKey = null;

      if (!fbUser) {
        setFirebaseProfile(null);
        setFirebaseEmailVerified(undefined);
        setCurrentUserId(null);
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      setCurrentUserId(fbUser.uid);
      setFirebaseEmailVerified(fbUser.emailVerified);
      setIsAuthenticated(true);

      unsubUserDoc = subscribeToFirestoreUser(fbUser.uid, profile => {
        if (profile) {
          hadProfileForUid = fbUser.uid;
          const synced = sanitizeUserProfile({
            ...profile,
            emailVerified: fbUser.emailVerified || profile.emailVerified
          });
          const claimsKey = `${synced.role}|${synced.status}|${synced.isMainAdmin}|${synced.isDelegate}`;
          if (lastClaimsKey && lastClaimsKey !== claimsKey) {
            // Refresh Firebase ID token immediately so updated role/claims take effect without manual logout
            fbUser.getIdToken(true).catch(() => {});
          }
          lastClaimsKey = claimsKey;
          setFirebaseProfile(synced);
          if (canApproveUsers(synced)) {
            if (!unsubAllUsers) {
              unsubAllUsers = subscribeToFirestoreUsers(all => {
                dataService.syncUsersFromFirestore(all);
              });
            }
          } else if (unsubAllUsers) {
            unsubAllUsers();
            unsubAllUsers = null;
          }
        } else {
          setFirebaseProfile(null);
          if (hadProfileForUid === fbUser.uid) {
            // Profile was deleted while session was active — revoke access immediately
            hadProfileForUid = null;
            clearPersistedSession();
            setIsAuthenticated(false);
            setCurrentUserId(null);
            firebaseSignOut().catch(() => {});
          }
        }
        setIsLoading(false);
      });
    });

    return () => {
      unsubAuth();
      if (unsubUserDoc) unsubUserDoc();
      if (unsubAllUsers) unsubAllUsers();
    };
  }, []);

  const currentUser: UserProfile = isLiveFirebase
    ? (firebaseProfile || GUEST_USER)
    : (users.find(u => u.id === currentUserId) || GUEST_USER);

  const accessState: AccountAccessState = isAuthenticated
    ? evaluateAccountAccess(currentUser, isLiveFirebase ? firebaseEmailVerified : currentUser.emailVerified)
    : 'UNAUTHENTICATED';

  const isAllowed = accessState === 'ALLOWED';

  const login = async (
    identifier: string,
    password: string,
    rememberMe = false
  ): Promise<{ success: boolean; message?: string }> => {
    const cleanIdentifier = identifier.trim().toLowerCase();

    if (!cleanIdentifier || !password) {
      return { success: false, message: 'Please enter your email/username and password.' };
    }

    // Live Firebase Authentication — NEVER falls back to local auth on failure
    if (isLiveFirebase && auth) {
      const fbResult = await firebaseSignIn(cleanIdentifier, password, rememberMe);
      if (!fbResult.success || !fbResult.uid) {
        return { success: false, message: fbResult.message || 'Invalid email or password.' };
      }

      if (!fbResult.profile) {
        return {
          success: false,
          message: 'Your Firebase authentication succeeded, but no user profile exists in Firestore. Contact the Main Administrator.'
        };
      }

      setFirebaseEmailVerified(fbResult.emailVerified);
      setFirebaseProfile(fbResult.profile);
      setCurrentUserId(fbResult.uid);
      setIsAuthenticated(true);
      setVerificationNotice(null);

      if (evaluateAccountAccess(fbResult.profile, fbResult.emailVerified) === 'ALLOWED') {
        dataService.recordAuthLogin(fbResult.profile);
      }

      return { success: true };
    }

    // Production builds without live Firebase MUST NOT allow offline credential bypass
    if (!isLocalDevAuthEnabled()) {
      return {
        success: false,
        message: 'Authentication service is unavailable. Live Firebase configuration is required in production.'
      };
    }

    // Local development / automated test mode: strictly verify in-memory salted hash
    const latestUsers = dataService.getUsers();
    const targetUser = latestUsers.find(
      u =>
        u.email.toLowerCase() === cleanIdentifier ||
        u.username?.toLowerCase() === cleanIdentifier ||
        u.phone === cleanIdentifier
    );

    if (!targetUser) {
      return { success: false, message: 'Invalid email, username, or password.' };
    }

    const passwordValid = await verifyLocalDevCredential(targetUser.email, password);
    if (!passwordValid) {
      dataService.logAudit(
        targetUser,
        'USER_LOGIN_FAILED',
        'AUTH',
        targetUser.id,
        targetUser.name,
        'Invalid password attempt',
        'FAILURE'
      );
      return { success: false, message: 'Invalid email, username, or password.' };
    }

    const targetAccess = evaluateAccountAccess(targetUser);
    setCurrentUserId(targetUser.id);
    setIsAuthenticated(true);
    setVerificationNotice(null);
    clearPersistedSession();

    if (targetAccess === 'ALLOWED') {
      dataService.recordAuthLogin(targetUser);
    }

    return { success: true };
  };

  const register = async (
    payload: RegisterPayload
  ): Promise<{ success: boolean; verificationSent?: boolean; message?: string }> => {
    const validation = validateRegistrationInput(payload);
    if (!validation.valid) {
      return { success: false, message: validation.message };
    }

    if (isLiveFirebase && auth) {
      const res = await firebaseRegisterAccount({
        fullName: payload.fullName,
        username: payload.username,
        email: payload.email,
        password: payload.password,
        phone: payload.phone,
        businessId: dataService.getSettings().id || 'biz_default',
        businessName: dataService.getSettings().businessName || 'K7 Enterprises'
      });
      if (!res.success || !res.profile) {
        return { success: false, message: res.message };
      }
      setFirebaseProfile(res.profile);
      setFirebaseEmailVerified(false);
      setCurrentUserId(res.profile.id);
      setIsAuthenticated(true);
      setVerificationNotice({
        type: res.verificationSent ? 'success' : 'error',
        message: res.message || 'Account created. Please verify your email.'
      });
      return { success: true, verificationSent: res.verificationSent, message: res.message };
    }

    if (!isLocalDevAuthEnabled()) {
      return {
        success: false,
        message: 'Registration requires live Firebase Authentication in production.'
      };
    }

    const regResult = dataService.registerUserAccount({
      name: payload.fullName,
      username: payload.username,
      email: payload.email,
      phone: payload.phone,
      emailVerified: false
    });

    if (!regResult.success || !regResult.user) {
      return { success: false, message: regResult.message };
    }

    await registerLocalDevCredential(regResult.user.email, payload.password);
    setCurrentUserId(regResult.user.id);
    setIsAuthenticated(true);
    clearPersistedSession();
    setVerificationNotice({
      type: 'success',
      message: `Account registered for ${regResult.user.email}. Verification email simulated in local dev mode.`
    });

    return {
      success: true,
      verificationSent: true,
      message: `Account registered for ${regResult.user.email}. Please verify your email address before administrator approval.`
    };
  };

  const resendVerificationEmail = async (): Promise<{ success: boolean; alreadyVerified?: boolean; message: string }> => {
    if (isLiveFirebase && auth) {
      const res = await firebaseResendVerification();
      if (res.alreadyVerified) {
        setFirebaseEmailVerified(true);
        if (firebaseProfile && !firebaseProfile.emailVerified) {
          setFirebaseProfile({ ...firebaseProfile, emailVerified: true });
        }
      }
      return res;
    }
    if (!isAuthenticated || currentUser.id === 'usr_guest') {
      return { success: false, message: 'No active session found.' };
    }
    dataService.logAudit(
      currentUser,
      'VERIFICATION_EMAIL_RESENT',
      'AUTH',
      currentUser.id,
      currentUser.name,
      `Verification link re-dispatched to ${currentUser.email}`
    );
    return {
      success: true,
      message: `Verification email re-sent to ${currentUser.email}.`
    };
  };

  const refreshVerificationStatus = async (): Promise<{ success: boolean; verified: boolean; message?: string }> => {
    if (isLiveFirebase && auth) {
      const res = await firebaseRefreshVerification();
      if (res.success) {
        setFirebaseEmailVerified(res.emailVerified);
        if (res.emailVerified && firebaseProfile && !firebaseProfile.emailVerified) {
          setFirebaseProfile({ ...firebaseProfile, emailVerified: true });
        }
      }
      return { success: res.success, verified: res.emailVerified, message: res.message };
    }

    const refreshed = dataService.getUsers().find(u => u.id === currentUserId);
    const verified = Boolean(refreshed?.emailVerified);
    return { success: true, verified };
  };

  const logout = useCallback(async (): Promise<void> => {
    if (isLiveFirebase && auth) {
      try {
        await firebaseSignOut();
      } catch (err) {
        console.warn('[Firebase Auth] Sign out error:', err);
      }
    }

    if (currentUser && currentUser.id !== 'usr_guest') {
      dataService.logAudit(currentUser, 'USER_LOGOUT', 'AUTH', currentUser.id, currentUser.name, 'Session terminated');
    }

    clearPersistedSession();
    setFirebaseProfile(null);
    setFirebaseEmailVerified(undefined);
    setVerificationNotice(null);
    setIsAuthenticated(false);
    setCurrentUserId(null);
  }, [currentUser]);

  const forgotPassword = async (email: string): Promise<{ success: boolean; message?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      return { success: false, message: 'Please enter a valid email address.' };
    }

    if (isLiveFirebase && auth) {
      return firebaseResetPassword(cleanEmail);
    }

    const user = users.find(u => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      return { success: false, message: `No registered account found matching "${cleanEmail}".` };
    }

    dataService.logAudit(user, 'PASSWORD_RESET_REQUESTED', 'AUTH', user.id, user.name, 'Password reset instructions triggered');
    return {
      success: true,
      message: `Password reset instructions have been triggered for ${user.name} (${cleanEmail}).`
    };
  };

  const switchRole = (role: UserRole) => {
    // Strictly disabled outside development mode and restricted to verified active admins
    if (!isDevTestMode || isLiveFirebase) return;
    if (!isAllowed || (currentUser.role !== 'admin' && !currentUser.isMainAdmin)) return;

    const targetUser = dataService.getUsers().find(u => u.role === role && u.status === 'ACTIVE' && u.emailVerified);
    if (targetUser) {
      setCurrentUserId(targetUser.id);
      setIsAuthenticated(true);
      clearPersistedSession();
    }
  };

  const approveUser = async (userId: string, role: UserRole): Promise<{ success: boolean; message?: string }> => {
    if (isLiveFirebase) {
      return firebaseApproveUser(userId, role, currentUser);
    }
    const res = dataService.approveUserAccount(userId, role, currentUser);
    return { success: res.success, message: res.message };
  };

  const rejectUser = async (userId: string, reason: string): Promise<{ success: boolean; message?: string }> => {
    if (isLiveFirebase) {
      return firebaseRejectUser(userId, reason, currentUser);
    }
    const res = dataService.rejectUserAccount(userId, reason, currentUser);
    return { success: res.success, message: res.message };
  };

  const assignUserRole = async (userId: string, newRole: UserRole): Promise<{ success: boolean; message?: string }> => {
    if (isLiveFirebase) {
      return firebaseAssignUserRole(userId, newRole, currentUser);
    }
    const res = dataService.assignUserRole(userId, newRole, currentUser);
    return { success: res.success, message: res.message };
  };

  const toggleUserActive = async (userId: string, nextActive: boolean): Promise<{ success: boolean; message?: string }> => {
    if (isLiveFirebase) {
      return firebaseSuspendOrReactivateUser(userId, !nextActive, currentUser);
    }
    const target = dataService.getUsers().find(u => u.id === userId);
    if (!target) {
      return { success: false, message: 'Target user not found.' };
    }
    const res = dataService.saveUser(
      { ...target, isActive: nextActive, status: nextActive ? 'ACTIVE' : 'SUSPENDED' },
      currentUser
    );
    return { success: res.success, message: res.message };
  };

  const setDelegateStatus = async (userId: string, isDelegate: boolean): Promise<{ success: boolean; message?: string }> => {
    if (isLiveFirebase) {
      return firebaseSetDelegateStatus(userId, isDelegate, currentUser);
    }
    const res = dataService.setUserDelegateStatus(userId, isDelegate, currentUser);
    return { success: res.success, message: res.message };
  };

  const deleteUser = async (userId: string): Promise<{ success: boolean; message?: string }> => {
    if (isLiveFirebase) {
      return firebaseDeleteUserAccount(userId, currentUser);
    }
    return dataService.deleteUserAccount(userId, currentUser);
  };

  const updateCurrentUserProfile = (data: Partial<UserProfile>): { success: boolean; message?: string } => {
    // Prevent self-modification of role, approval status, or delegate flags
    const safePatch: Partial<UserProfile> = {
      name: data.name ?? currentUser.name,
      phone: data.phone ?? currentUser.phone,
      address: data.address ?? currentUser.address,
      city: data.city ?? currentUser.city,
      pincode: data.pincode ?? currentUser.pincode
    };
    const updated: UserProfile = { ...currentUser, ...safePatch };
    return dataService.saveUser(updated, currentUser);
  };

  const isMainAdmin = isAllowed && isMainAdminUser(currentUser);
  const isDelegate = isAllowed && Boolean(currentUser.isDelegate && currentUser.role === 'admin');
  const canApproveAccounts = isAllowed && canApproveUsers(currentUser);
  const isAdmin = isAllowed && (currentUser.role === 'admin' || isMainAdmin);
  const isOperations = isAllowed && (currentUser.role === 'distributor' || isAdmin);
  const isSalesRep = isAllowed && currentUser.role === 'sales_rep';
  const isRetailer = isAllowed && currentUser.role === 'retailer';
  const isDelivery = isAllowed && currentUser.role === 'delivery';

  const value: AuthContextType = {
    currentUser,
    activeRole: currentUser.role,
    isAuthenticated,
    isLoading,
    accessState,
    verificationNotice,
    clearVerificationNotice: () => setVerificationNotice(null),
    login,
    register,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout,
    forgotPassword,
    switchRole,
    approveUser,
    rejectUser,
    assignUserRole,
    toggleUserActive,
    setDelegateStatus,
    deleteUser,
    allUsers: users,
    updateCurrentUserProfile,
    isAdmin,
    isMainAdmin,
    isDelegate,
    canApproveAccounts,
    isOperations,
    isSalesRep,
    isRetailer,
    isDelivery,
    isDevTestMode: isDevTestMode && !isLiveFirebase,
    isFirebaseConnected: isLiveFirebase
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
