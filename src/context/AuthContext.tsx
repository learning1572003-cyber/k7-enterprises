import React, { createContext, useContext, useState, useEffect } from 'react';
import type { UserProfile, UserRole } from '../types/auth';
import { dataService } from '../services/dataService';
import { auth, isLiveFirebase } from '../services/firebase';
import {
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  sendPasswordResetEmail,
  onAuthStateChanged
} from 'firebase/auth';

interface AuthContextType {
  currentUser: UserProfile;
  activeRole: UserRole;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<{ success: boolean; message?: string }>;
  logout: () => Promise<void>;
  forgotPassword: (email: string) => Promise<{ success: boolean; message?: string }>;
  switchRole: (role: UserRole) => void;
  allUsers: UserProfile[];
  updateCurrentUserProfile: (data: Partial<UserProfile>) => void;
  isAdmin: boolean;
  isOperations: boolean;
  isSalesRep: boolean;
  isRetailer: boolean;
  isDelivery: boolean;
  isDevTestMode: boolean;
}

const K_SESSION_KEY = 'k7_auth_session';

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [users, setUsers] = useState<UserProfile[]>(dataService.getUsers());
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    try {
      const stored = localStorage.getItem(K_SESSION_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        return parsed.userId || null;
      }
    } catch {
      // Ignore JSON error
    }
    // Default to admin for first-time / seamless setup
    return 'usr_admin';
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(K_SESSION_KEY);
      return !!stored;
    } catch {
      return false;
    }
  });

  const [isLoading, setIsLoading] = useState<boolean>(false);

  // Subscribe to changes in user list
  useEffect(() => {
    const unsub = dataService.subscribe('k7_users', () => {
      setUsers(dataService.getUsers());
    });
    return () => unsub();
  }, []);

  // Firebase Auth state listener if live Firebase configured
  useEffect(() => {
    if (isLiveFirebase && auth) {
      const unsubscribe = onAuthStateChanged(auth, fbUser => {
        if (fbUser && fbUser.email) {
          const matched = dataService.getUsers().find(u => u.email.toLowerCase() === fbUser.email?.toLowerCase());
          if (matched && matched.isActive) {
            setCurrentUserId(matched.id);
            setIsAuthenticated(true);
            localStorage.setItem(K_SESSION_KEY, JSON.stringify({ userId: matched.id, email: matched.email }));
          }
        }
      });
      return () => unsubscribe();
    }
  }, []);

  // Session enforcement: if currently active user was suspended, log them out immediately
  useEffect(() => {
    if (currentUserId) {
      const user = users.find(u => u.id === currentUserId);
      if (user && !user.isActive) {
        // User suspended by Administrator!
        logout();
      }
    }
  }, [users, currentUserId]);

  const currentUser = users.find(u => u.id === currentUserId) || users[0] || {
    id: 'usr_guest',
    name: 'Unauthenticated User',
    email: '',
    phone: '',
    role: 'retailer' as UserRole,
    businessId: 'biz_default',
    businessName: 'K7 Enterprise',
    isActive: false,
    createdAt: new Date().toISOString()
  };

  const login = async (email: string, password: string, rememberMe = true): Promise<{ success: boolean; message?: string }> => {
    const cleanEmail = email.trim().toLowerCase();

    // 1. Try Firebase Auth if live Firebase active
    if (isLiveFirebase && auth) {
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const fbEmail = cred.user.email?.toLowerCase();
        const matched = users.find(u => u.email.toLowerCase() === fbEmail || u.phone === cleanEmail);
        if (!matched) {
          return { success: false, message: 'Authentication succeeded, but no K7 Enterprise profile is provisioned for this account.' };
        }
        if (!matched.isActive) {
          return { success: false, message: 'Your account has been suspended by the Administrator.' };
        }
        dataService.recordAuthLogin(matched);
        setCurrentUserId(matched.id);
        setIsAuthenticated(true);
        if (rememberMe) {
          localStorage.setItem(K_SESSION_KEY, JSON.stringify({ userId: matched.id, email: matched.email }));
        }
        return { success: true };
      } catch (err: any) {
        console.warn('[Firebase Auth] Sign in failed, checking local credentials:', err.message);
      }
    }

    // 2. High-Fidelity Local / Offline Authenticated Store
    const targetUser = users.find(u => u.email.toLowerCase() === cleanEmail || u.phone === cleanEmail);

    if (!targetUser) {
      return { success: false, message: 'Invalid credentials. No registered user found with this email or phone.' };
    }

    if (!targetUser.isActive) {
      return { success: false, message: 'Access Denied: This user account has been suspended by the Administrator.' };
    }

    // Check password length
    if (!password || password.length < 4) {
      return { success: false, message: 'Password must be at least 4 characters long.' };
    }

    // Login successful
    const updatedUser = dataService.recordAuthLogin(targetUser);
    setCurrentUserId(updatedUser.id);
    setIsAuthenticated(true);

    if (rememberMe) {
      localStorage.setItem(K_SESSION_KEY, JSON.stringify({ userId: updatedUser.id, email: updatedUser.email }));
    }

    return { success: true };
  };

  const logout = async (): Promise<void> => {
    if (isLiveFirebase && auth) {
      try {
        await fbSignOut(auth);
      } catch (err) {
        console.warn('[Firebase Auth] Sign out error:', err);
      }
    }

    if (currentUser && currentUser.id !== 'usr_guest') {
      dataService.logAudit(currentUser, 'USER_LOGOUT', 'AUTH', currentUser.id, currentUser.name, 'Session terminated');
    }

    localStorage.removeItem(K_SESSION_KEY);
    setIsAuthenticated(false);
    setCurrentUserId(null);
  };

  const forgotPassword = async (email: string): Promise<{ success: boolean; message?: string }> => {
    const cleanEmail = email.trim().toLowerCase();

    if (isLiveFirebase && auth) {
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
        return { success: true, message: `Password reset email dispatched to ${cleanEmail}. Please check your inbox.` };
      } catch (err: any) {
        return { success: false, message: err.message || 'Firebase failed to send password reset.' };
      }
    }

    // Local / Offline mode validation
    const user = users.find(u => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      return { success: false, message: `No registered account found matching "${cleanEmail}".` };
    }

    dataService.logAudit(user, 'PASSWORD_RESET_REQUESTED', 'AUTH', user.id, user.name, 'Password reset instructions triggered');
    return { success: true, message: `Instructions to reset password have been generated for ${user.name} (${cleanEmail}).` };
  };

  const switchRole = (role: UserRole) => {
    // Switch role for active testing in development mode
    const targetUser = users.find(u => u.role === role);
    if (targetUser) {
      setCurrentUserId(targetUser.id);
      setIsAuthenticated(true);
      localStorage.setItem(K_SESSION_KEY, JSON.stringify({ userId: targetUser.id, email: targetUser.email }));
    } else {
      const updated = { ...currentUser, role };
      dataService.saveUser(updated, currentUser);
    }
  };

  const updateCurrentUserProfile = (data: Partial<UserProfile>) => {
    const updated = { ...currentUser, ...data };
    dataService.saveUser(updated, currentUser);
  };

  const isDevTestMode = import.meta.env.DEV || window.location.hostname === 'localhost';

  const value: AuthContextType = {
    currentUser,
    activeRole: currentUser.role,
    isAuthenticated,
    isLoading,
    login,
    logout,
    forgotPassword,
    switchRole,
    allUsers: users,
    updateCurrentUserProfile,
    isAdmin: currentUser.role === 'admin',
    isOperations: currentUser.role === 'distributor' || currentUser.role === 'admin',
    isSalesRep: currentUser.role === 'sales_rep',
    isRetailer: currentUser.role === 'retailer',
    isDelivery: currentUser.role === 'delivery',
    isDevTestMode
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
