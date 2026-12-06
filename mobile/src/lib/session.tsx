import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  clearAdminAuth,
  loadStoredSession,
  resetAllSession,
  saveAdminAuth,
  saveClientPaired,
  saveRoleAndServer,
  type AppRole,
  type StoredSession,
} from './storage';
import { startNativeClientService, stopNativeClientService, getClientConfig } from './link';

type SessionContextValue = {
  ready: boolean;
  session: StoredSession;
  reload: () => Promise<void>;
  chooseRole: (role: AppRole, serverUrl: string) => Promise<void>;
  setAdminSession: (
    serverUrl: string,
    token: string,
    user: NonNullable<StoredSession['adminUser']>,
  ) => Promise<void>;
  setClientPairedSession: (
    serverUrl: string,
    deviceId: string,
    deviceToken: string,
    adminEmail: string | null,
  ) => Promise<void>;
  signOutAdmin: () => Promise<void>;
  resetRole: () => Promise<void>;
};

const EMPTY_SESSION: StoredSession = {
  role: null,
  serverUrl: '',
  adminToken: null,
  adminUser: null,
  clientRegistered: false,
  clientDeviceId: null,
  clientDeviceToken: null,
  clientAdminEmail: null,
  pendingPairingId: null,
  pendingPairingToken: null,
  pendingInviteToken: null,
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<StoredSession>(EMPTY_SESSION);

  const reload = useCallback(async () => {
    const loaded = await loadStoredSession();
    
    // Check native config for client registration recovery
    const nativeConfig = getClientConfig();
    if (nativeConfig.registered && nativeConfig.role === 'client' && nativeConfig.deviceToken && nativeConfig.deviceId && nativeConfig.wsUrl) {
      // Native has a registered client but JS storage doesn't match - recover
      if (!loaded.clientRegistered || loaded.clientDeviceId !== nativeConfig.deviceId || loaded.clientDeviceToken !== nativeConfig.deviceToken) {
        // Extract server URL from native wsUrl (ws://host:port/ws/device -> http://host:port)
        let serverUrl = '';
        try {
          const wsUrl = nativeConfig.wsUrl || '';
          const url = new URL(wsUrl);
          serverUrl = `${url.protocol.replace('ws', 'http')}//${url.host}`;
        } catch {
          serverUrl = loaded.serverUrl;
        }
        
        if (serverUrl) {
          await saveClientPaired(serverUrl, nativeConfig.deviceId, nativeConfig.deviceToken, loaded.clientAdminEmail);
          // Reload to get updated session
          const reloaded = await loadStoredSession();
          setSession(reloaded);
          startNativeClientService(serverUrl, nativeConfig.deviceId, nativeConfig.deviceToken);
          setReady(true);
          return;
        }
      }
    }
    
    setSession(loaded);
    if (loaded.role === 'client' && loaded.clientRegistered && loaded.clientDeviceId && loaded.clientDeviceToken && loaded.serverUrl) {
      startNativeClientService(loaded.serverUrl, loaded.clientDeviceId, loaded.clientDeviceToken);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return reload();
      return undefined;
    });
    return () => {
      active = false;
    };
  }, [reload]);

  const chooseRole = useCallback(async (role: AppRole, serverUrl: string) => {
    await saveRoleAndServer(role, serverUrl);
    await reload();
  }, [reload]);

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

  const setClientPairedSession = useCallback(
    async (serverUrl: string, deviceId: string, deviceToken: string, adminEmail: string | null) => {
      await saveClientPaired(serverUrl, deviceId, deviceToken, adminEmail);
      startNativeClientService(serverUrl, deviceId, deviceToken, true);
      await reload();
    },
    [reload],
  );

  const signOutAdmin = useCallback(async () => {
    await clearAdminAuth();
    await reload();
  }, [reload]);

  const resetRole = useCallback(async () => {
    stopNativeClientService();
    await resetAllSession();
    await reload();
  }, [reload]);

  return (
    <SessionContext.Provider
      value={{
        ready,
        session,
        reload,
        chooseRole,
        setAdminSession,
        setClientPairedSession,
        signOutAdmin,
        resetRole,
      }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
