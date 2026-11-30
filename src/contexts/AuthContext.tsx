import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser, PatientProfile, UserRole } from '../types/medihome';

interface AuthContextValue {
  user: AuthUser | null;
  profile: PatientProfile | null;
  loading: boolean;
  signInWithGoogle: () => Promise<AuthUser>;
  loginWithPassword: (identifier: string, password: string) => Promise<AuthUser>;
  registerPatient: (input: {
    fullName: string;
    email: string;
    mobileNumber: string;
    password: string;
    dpdpConsent: boolean;
  }) => Promise<{ user: AuthUser; sandboxOtpPreview?: string }>;
  loginDemoRole: (role: UserRole) => Promise<AuthUser>;
  verifyOtp: (mobileNumber: string, otp: string) => Promise<void>;
  refreshAccount: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<PatientProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshAccount = useCallback(async () => {
    const data = await apiFetch<{ user: AuthUser; profile: PatientProfile | null }>('/auth/me');
    setUser(data.user);
    setProfile(data.profile);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          setAuthToken(idToken);
          const data = await apiFetch<{ user: AuthUser; profile: PatientProfile | null }>('/auth/me');
          setUser(data.user);
          setProfile(data.profile);
        } catch (err) {
          console.error('Failed to sync Firebase user:', err);
          setAuthToken(null);
          setUser(null);
        }
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const signInWithGoogle = async () => {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const idToken = await cred.user.getIdToken();
    setAuthToken(idToken);
    const data = await apiFetch<{ user: AuthUser; profile: PatientProfile | null }>('/auth/me');
    setUser(data.user);
    setProfile(data.profile);
    return data.user;
  };

  const loginWithPassword = async (identifier: string, password: string) => {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    await refreshAccount();
    return res.user;
  };

  const registerPatient: AuthContextValue['registerPatient'] = async (input) => {
    const res = await apiFetch<{ token: string; user: AuthUser; sandboxOtpPreview?: string }>(
      '/auth/register',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    setAuthToken(res.token);
    setUser(res.user);
    await refreshAccount();
    return { user: res.user, sandboxOtpPreview: res.sandboxOtpPreview };
  };

  const loginDemoRole = async (role: UserRole) => {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    await refreshAccount();
    return res.user;
  };

  const verifyOtp = async (mobileNumber: string, otp: string) => {
    await apiFetch('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ mobileNumber, otp }),
    });
    await refreshAccount();
  };

  const logout = async () => {
    setAuthToken(null);
    setUser(null);
    setProfile(null);
    try {
      await firebaseSignOut(auth);
    } catch {
      // ignore if signed in via local token
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        signInWithGoogle,
        loginWithPassword,
        registerPatient,
        loginDemoRole,
        verifyOtp,
        refreshAccount,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
