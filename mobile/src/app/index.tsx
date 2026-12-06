import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';

import { ClientClockScreen } from '@/components/ClientClockScreen';
import { ClientSetupScreen } from '@/components/ClientSetupScreen';
import { RoleSelectScreen } from '@/components/RoleSelectScreen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { api } from '@/lib/api';
import { buildDeviceMeta } from '@/lib/deviceMeta';
import {
  applyProvisioningDefaults,
  clearProvisioningConfig,
  getClientConfig,
  getProvisioningConfig,
  startNativeClientService,
} from '@/lib/link';
import { useSession } from '@/lib/session';
import { normalizeServerUrl, saveClientPaired } from '@/lib/storage';

type StartupPhase =
  | 'loading'      // reading storage
  | 'checking'     // pinging server to detect existing registration
  | 'ready';       // show the right screen

export default function EntryGateScreen() {
  const { ready, session, reload } = useSession();
  const [phase, setPhase] = useState<StartupPhase>('loading');
  const [checkLabel, setCheckLabel] = useState('Checking registration…');
  const checked = useRef(false);

  useEffect(() => {
    if (!ready || checked.current) return;
    checked.current = true;

    void (async () => {
      // ── Path 1: already fully registered in JS storage ──────────────────
      if (session.clientRegistered && session.clientDeviceToken && session.serverUrl) {
        setPhase('checking');
        setCheckLabel('Verifying link with server…');
        try {
          await api.checkDeviceRegistration(session.serverUrl, session.clientDeviceToken);
          // Confirmed on server — service should already be started by session.reload()
          setPhase('ready');
          return;
        } catch {
          // Server says token is invalid (device was deleted) — fall through to setup
          setPhase('ready');
          return;
        }
      }

      // ── Path 1b: Device Owner provisioning left us a server + invite ────
      if (!session.clientRegistered) {
        const provisioning = getProvisioningConfig();
        if (provisioning.inviteToken && provisioning.serverUrl) {
          const serverUrl = normalizeServerUrl(provisioning.serverUrl);
          setPhase('checking');
          setCheckLabel('Finishing Device Owner setup…');
          applyProvisioningDefaults();
          try {
            const res = await api.acceptAdminInvite(
              serverUrl,
              provisioning.inviteToken,
              buildDeviceMeta(),
            );
            await saveClientPaired(serverUrl, res.deviceId, res.deviceToken, res.adminEmail);
            clearProvisioningConfig();
            startNativeClientService(serverUrl, res.deviceId, res.deviceToken, true);
            await reload();
            setPhase('ready');
            return;
          } catch {
            // Invite expired or the server is unreachable — fall through to the
            // manual setup screen, where a fresh QR code can be scanned.
            clearProvisioningConfig();
            setPhase('ready');
            return;
          }
        }
      }

      // ── Path 2: not yet registered, but native module already has config ─
      if (!session.clientRegistered) {
        const native = getClientConfig();
        if (native.registered && native.deviceToken && native.deviceId && native.wsUrl) {
          let serverUrl = session.serverUrl;
          try {
            const url = new URL(native.wsUrl);
            serverUrl = `${url.protocol.replace('ws', 'http')}//${url.host}`;
          } catch {
            // keep existing serverUrl
          }

          if (serverUrl) {
            setPhase('checking');
            setCheckLabel('Detecting existing registration…');
            try {
              const info = await api.checkDeviceRegistration(serverUrl, native.deviceToken);
              // Confirmed — persist to JS storage and start the service
              await saveClientPaired(serverUrl, info.deviceId, native.deviceToken, info.adminEmail);
              startNativeClientService(serverUrl, info.deviceId, native.deviceToken, true);
              await reload();
              setPhase('ready');
              return;
            } catch {
              // Not registered on server, continue to setup
            }
          }
        }
      }

      // ── Path 3: pending pairing session that was claimed off-screen ──────
      if (!session.clientRegistered &&
          session.pendingPairingId && session.pendingPairingToken && session.serverUrl) {
        setPhase('checking');
        setCheckLabel('Checking pairing status…');
        try {
          const res = await api.pollPairingStatus(
            session.serverUrl,
            session.pendingPairingId,
            session.pendingPairingToken,
          );
          if (res.status === 'claimed' && res.deviceToken && res.deviceId) {
            await saveClientPaired(session.serverUrl, res.deviceId, res.deviceToken, null);
            startNativeClientService(session.serverUrl, res.deviceId, res.deviceToken, true);
            await reload();
            setPhase('ready');
            return;
          }
        } catch {
          // ignore — setup screen will handle it
        }
      }

      setPhase('ready');
    })();
  }, [ready, session, reload]);

  // ── Render ───────────────────────────────────────────────────────────────

  if (!ready || phase === 'loading') {
    return (
      <ThemedView style={styles.center}>
        <ActivityIndicator size="large" />
      </ThemedView>
    );
  }

  if (phase === 'checking') {
    return (
      <ThemedView style={styles.center}>
        <ActivityIndicator size="large" />
        <ThemedText type="small" themeColor="textSecondary" style={styles.label}>
          {checkLabel}
        </ThemedText>
      </ThemedView>
    );
  }

  // phase === 'ready' (client-only)
  if (session.clientRegistered) return <ClientClockScreen />;
  if (session.serverUrl) return <ClientSetupScreen />;
  return <RoleSelectScreen />;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
  },
  label: {
    marginTop: 8,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
});
