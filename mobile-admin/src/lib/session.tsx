import React, { createContext, useCallback, useContext, useState } from 'react';
import { useAsyncEffect } from '@/hooks/use-async-effect';
import {
  clearAdminAuth,
  loadStoredSession,
  resetAllSession,
  saveAdminAuth,
  type StoredSession,
} from './storage';

type SessionContextValue = {
  ready: boolean;
  session: StoredSession;
  reload: () => Promise<void>;
  setAdminSession: (
    serverUrl: string,
    token: string,
    user: NonNullable<StoredSession['adminUser']>,
  ) => Promise<void>;
  signOutAdmin: () => Promise<void>;
  resetSession: () => Promise<void>;
};

const EMPTY_SESSION: StoredSession = {
  serverUrl: '',
  adminToken: null,
  adminUser: null,
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<StoredSession>(EMPTY_SESSION);

  const reload = useCallback(async () => {
    const loaded = await loadStoredSession();
    setSession(loaded);
    setReady(true);
  }, []);

  useAsyncEffect(reload, [reload]);

  const setAdminSession = useCallback(
    async (
      serverUrl: string,
      token: string,
      user: NonNullable<StoredSession['adminUser']>,
    ) => {
      await saveAdminAuth(serverUrl, token, user);
      await reload();
    },
    [reload],
  );

  const signOutAdmin = useCallback(async () => {
    await clearAdminAuth();
    await reload();
  }, [reload]);

  const resetSession = useCallback(async () => {
    await resetAllSession();
    await reload();
  }, [reload]);

  return (
    <SessionContext.Provider value={{ ready, session, reload, setAdminSession, signOutAdmin, resetSession }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
