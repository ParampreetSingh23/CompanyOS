'use client';

import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { AuthResult, LoginInput, Me, PermissionKey } from '@companyos/shared';
import { api, refreshSession, setAccessToken, setSessionLostHandler } from './api';

type Status = 'loading' | 'authenticated' | 'anonymous';
interface AuthState {
  status: Status;
  user: Me | null;
  /** True when the signed-in user holds any of the given permissions. UI convenience only: the API enforces access. */
  can: (...anyOf: PermissionKey[]) => boolean;
  login: (input: LoginInput) => Promise<void>;
  /** Adopt a session returned by the API (login, accepted invitation). */
  adopt: (result: AuthResult) => void;
  logout: () => Promise<void>;
  setUser: (user: Me) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<Me | null>(null);

  const adopt = useCallback((result: AuthResult) => {
    setAccessToken(result.accessToken);
    setUser(result.user);
    setStatus('authenticated');
  }, []);

  const clear = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setStatus('anonymous');
    queryClient.clear(); // never show one person's cached data to the next
  }, [queryClient]);

  useEffect(() => {
    setSessionLostHandler(clear);
    // Restore the session from the HTTP-only refresh cookie on first load.
    void refreshSession().then((result) => (result ? adopt(result) : setStatus('anonymous')));
  }, [adopt, clear]);

  const value = useMemo<AuthState>(() => ({
    status,
    user,
    can: (...anyOf) => anyOf.some((p) => user?.permissions.includes(p)),
    login: async (input) => adopt(await api<AuthResult>('/auth/login', { body: input })),
    adopt,
    logout: async () => {
      await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
      clear();
    },
    setUser,
  }), [status, user, adopt, clear]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** The signed-in user. Only call inside the authenticated app shell. */
export function useMe(): Me {
  const { user } = useAuth();
  if (!user) throw new Error('useMe requires an authenticated user');
  return user;
}
