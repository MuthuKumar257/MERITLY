import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, getStoredTokens, setStoredTokens } from '../services/api';
import { UserProfile } from '../types/api';

export type PublicRegisterRole = 'DONOR' | 'COLLECTION_MANAGER' | 'SHELTER_MANAGER' | 'VOLUNTEER';

interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  user: UserProfile;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (payload: {
    email: string;
    password: string;
    name: string;
    phone?: string;
    role: PublicRegisterRole;
  }) => Promise<UserProfile>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(
    Boolean(getStoredTokens().accessToken || getStoredTokens().refreshToken),
  );

  const clearAuthAndCache = useCallback(() => {
    setStoredTokens(null, null);
    setUser(null);
    qc.clear();
  }, [qc]);

  const refreshUser = useCallback(async () => {
    const tokens = getStoredTokens();
    if (!tokens.accessToken && !tokens.refreshToken) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await apiFetch<UserProfile>('/auth/me');
      setUser((prev) => {
        if (prev && (prev.userId !== me.userId || prev.approvalStatus !== me.approvalStatus || prev.role !== me.role)) {
          void qc.invalidateQueries();
        }
        return me;
      });
    } catch {
      clearAuthAndCache();
    } finally {
      setLoading(false);
    }
  }, [clearAuthAndCache, qc]);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  // Synchronize revocation/suspension and cross-tab logouts
  useEffect(() => {
    const onInvalidated = () => {
      clearAuthAndCache();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'blanket_run_access_token') {
        if (!e.newValue) {
          setUser(null);
          qc.clear();
        } else {
          qc.clear();
          void refreshUser();
        }
      }
    };
    const onFocus = () => {
      if (getStoredTokens().accessToken) {
        void refreshUser();
      }
    };
    window.addEventListener('meritly:auth-invalidated', onInvalidated);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('meritly:auth-invalidated', onInvalidated);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
    };
  }, [clearAuthAndCache, qc, refreshUser]);

  // Poll approval status automatically for PENDING managers so approval unlocks without manual reload
  useEffect(() => {
    if (!user || user.approvalStatus !== 'PENDING') return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void refreshUser();
      }
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [refreshUser, user]);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<AuthSessionResult>('/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthRefresh: true,
    });
    qc.clear();
    setStoredTokens(res.accessToken, res.refreshToken);
    setUser(res.user);
    return res.user;
  };

  const register = async (payload: {
    email: string;
    password: string;
    name: string;
    phone?: string;
    role: PublicRegisterRole;
  }) => {
    const res = await apiFetch<AuthSessionResult>('/auth/register', {
      method: 'POST',
      body: payload,
      skipAuthRefresh: true,
    });
    qc.clear();
    setStoredTokens(res.accessToken, res.refreshToken);
    setUser(res.user);
    return res.user;
  };

  const logout = async () => {
    const { refreshToken } = getStoredTokens();
    try {
      await apiFetch('/auth/logout', {
        method: 'POST',
        body: refreshToken ? { refreshToken } : {},
        skipAuthRefresh: true,
      });
    } catch {
      // Clear local tokens even if server session already expired
    }
    clearAuthAndCache();
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    const res = await apiFetch<AuthSessionResult>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    setStoredTokens(res.accessToken, res.refreshToken);
    setUser(res.user);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, changePassword, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
