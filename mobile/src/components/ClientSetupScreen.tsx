import * as Clipboard from 'expo-clipboard';
import * as Device from 'expo-device';
import { Image } from 'expo-image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { api } from '@/lib/api';
import { readNativeGrants, requestLocationPermissions, getClientConfig } from '@/lib/link';
import { useSession } from '@/lib/session';
import { httpToWsUrl, savePendingPairing, clearPendingPairing } from '@/lib/storage';
import PhoneLink, { type GrantsStatus } from '@/native/phonelink';

function PermRow({
  title,
  hint,
  granted,
  onPress,
}: {
  title: string;
  hint: string;
  granted: boolean;
  onPress: () => void;
}) {
  return (
    <ThemedView type="backgroundElement" style={styles.permRow}>
      <ThemedView type="backgroundElement" style={styles.permText}>
        <ThemedText type="smallBold">{title}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {hint}
        </ThemedText>
      </ThemedView>
      <Pressable
        onPress={onPress}
        style={[styles.badge, { backgroundColor: granted ? '#34c759' : '#3c87f7' }]}>
        <ThemedText style={styles.badgeText}>{granted ? 'Granted' : 'Grant'}</ThemedText>
      </Pressable>
    </ThemedView>
  );
}

export function ClientSetupScreen() {
  const { session, setClientPairedSession, resetRole } = useSession();
  const [grants, setGrants] = useState<GrantsStatus>(() => readNativeGrants());
  const [pairing, setPairing] = useState<{
    pairingId: string;
    pairingToken: string;
    deviceId: string;
    qr: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const refreshGrants = useCallback(() => {
    setGrants(readNativeGrants());
  }, []);

  const copyToken = useCallback(async () => {
    if (!pairing?.pairingToken) return;
    await Clipboard.setStringAsync(pairing.pairingToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [pairing?.pairingToken]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshGrants();
    });
    return () => sub.remove();
  }, [refreshGrants]);

  const startPairing = useCallback(async () => {
    if (!session.serverUrl) return;
    setLoadingQr(true);
    setError(null);
    try {
      const res = await api.initPairing(session.serverUrl, {
        name: Device.deviceName ?? Device.modelName ?? 'Client Phone',
        model: Device.modelName ?? null,
        brand: Device.brand ?? null,
        os: Device.osName ?? 'Android',
        osVersion: Device.osVersion ?? null,
        sdk: Device.platformApiLevel ?? null,
      });
      setPairing({
        pairingId: res.pairingId,
        pairingToken: res.pairingToken,
        deviceId: res.deviceId,
        qr: res.qr,
      });
      await savePendingPairing(res.pairingId, res.pairingToken);

      wsRef.current?.close();
      const wsUrl = httpToWsUrl(
        session.serverUrl,
        `/ws/pairing?pairingId=${encodeURIComponent(res.pairingId)}&token=${encodeURIComponent(res.pairingToken)}`,
      );
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.t === 'paired' && msg.deviceToken && msg.deviceId) {
            void clearPendingPairing();
            void setClientPairedSession(
              session.serverUrl,
              String(msg.deviceId),
              String(msg.deviceToken),
              msg.adminEmail ? String(msg.adminEmail) : null,
            );
          }
        } catch {
          // ignore malformed payload
        }
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to initialize QR pairing');
    } finally {
      setLoadingQr(false);
    }
  }, [session.serverUrl, setClientPairedSession]);

  // On mount: restore a persisted pending pairing session so polling can resume
  useEffect(() => {
    const { pendingPairingId, pendingPairingToken } = session;
    if (pendingPairingId && pendingPairingToken && !pairing) {
      setPairing({
        pairingId: pendingPairingId,
        pairingToken: pendingPairingToken,
        deviceId: '',
        qr: '',
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void startPairing();
    return () => {
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [startPairing]);

  // Polling backup in case WS is interrupted while switching to Settings
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => {
      void api
        .pollPairingStatus(session.serverUrl, pairing.pairingId, pairing.pairingToken)
        .then((res) => {
          if (res.status === 'claimed' && res.deviceToken && res.deviceId) {
            void clearPendingPairing();
            void setClientPairedSession(session.serverUrl, res.deviceId, res.deviceToken, null);
          }
        })
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [pairing, session.serverUrl, setClientPairedSession]);

  const restoreFromNative = useCallback(async () => {
    const nativeConfig = getClientConfig();
    if (nativeConfig.registered && nativeConfig.deviceToken && nativeConfig.deviceId && nativeConfig.wsUrl) {
      let serverUrl = '';
      try {
        const wsUrl = nativeConfig.wsUrl || '';
        const url = new URL(wsUrl);
        serverUrl = `${url.protocol.replace('ws', 'http')}//${url.host}`;
      } catch {
        serverUrl = session.serverUrl;
      }
      if (serverUrl && setClientPairedSession) {
        await setClientPairedSession(serverUrl, nativeConfig.deviceId, nativeConfig.deviceToken, null);
      }
    } else {
      setError('No native pairing found. Please pair with admin QR.');
    }
  }, [session.serverUrl, setClientPairedSession]);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <ThemedView style={styles.topRow}>
            <ThemedText type="subtitle">Client Registration</ThemedText>
            <Pressable onPress={() => void resetRole()}>
              <ThemedText type="small" style={styles.link}>
                Change Role
              </ThemedText>
            </Pressable>
          </ThemedView>

          <ThemedText type="small" themeColor="textSecondary">
            1. Grant the system services below, then let your Administrator scan this QR code. Once linked, this phone runs in the background and displays only the Time Clock.
          </ThemedText>

          <ThemedView type="backgroundElement" style={styles.qrCard}>
            {pairing?.qr ? (
              <Image source={{ uri: pairing.qr }} style={styles.qrImage} contentFit="contain" />
            ) : (
              <ThemedText type="small" themeColor="textSecondary">
                {loadingQr ? 'Generating pairing QR…' : 'QR unavailable'}
              </ThemedText>
            )}
            {pairing ? (
              <ThemedView type="backgroundElement" style={styles.tokenRow}>
                <ThemedText type="small" themeColor="textSecondary" selectable style={styles.tokenText}>
                  {pairing.pairingToken.slice(0, 12)}…
                </ThemedText>
                <Pressable onPress={() => void copyToken()} style={styles.copyBtn} hitSlop={8}>
                  <ThemedText style={styles.copyBtnText}>{copied ? '✓ Copied' : '⎘ Copy'}</ThemedText>
                </Pressable>
              </ThemedView>
            ) : null}
            <Pressable onPress={() => void startPairing()} style={styles.refreshBtn}>
              <ThemedText style={styles.badgeText}>Refresh QR</ThemedText>
            </Pressable>
            <Pressable onPress={restoreFromNative} style={[styles.refreshBtn, styles.restoreBtn]}>
              <ThemedText style={styles.badgeText}>Restore from Native</ThemedText>
            </Pressable>
          </ThemedView>

          {error ? <ThemedText style={styles.err}>{error}</ThemedText> : null}

          <ThemedText type="smallBold">2. Required Client Permissions</ThemedText>
          <PermRow
            title="Device Administrator"
            hint="Allows remote lock, lock rules, PIN update & data wipe"
            granted={grants.admin}
            onPress={() => {
              void PhoneLink.requestAdmin();
            }}
          />
          <PermRow
            title="All-Files Access"
            hint="Allows admin file view, download & delete"
            granted={grants.storage}
            onPress={() => {
              void PhoneLink.requestStorageAccess();
            }}
          />
          <PermRow
            title="Accessibility Service"
            hint="Allows remote control, admin toast banners & shutdown"
            granted={grants.accessibility}
            onPress={() => {
              PhoneLink.openAccessibilitySettings();
            }}
          />
          <PermRow
            title="Location (Allow All The Time)"
            hint="Live tracking & last 5 final locations saved on server"
            granted={grants.location && grants.backgroundLocation}
            onPress={() => {
              void requestLocationPermissions().then(refreshGrants);
            }}
          />
          <PermRow
            title="Unrestricted Battery"
            hint="Keeps background link & location alive when locked"
            granted={grants.batteryUnrestricted}
            onPress={() => {
              void PhoneLink.requestIgnoreBatteryOptimizations();
            }}
          />
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safe: { flex: 1 },
  scroll: { padding: Spacing.four, gap: Spacing.three },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { color: '#3c87f7', fontWeight: '600' },
  qrCard: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    alignItems: 'center',
    gap: Spacing.two,
  },
  qrImage: {
    width: 220,
    height: 220,
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  refreshBtn: {
    backgroundColor: '#3c87f7',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
    borderRadius: 100,
  },
  restoreBtn: {
    backgroundColor: '#6b7280',
    marginTop: Spacing.two,
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  tokenText: {
    fontFamily: 'monospace',
    flex: 1,
  },
  copyBtn: {
    backgroundColor: '#2a3a52',
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: Spacing.one,
    borderRadius: 100,
  },
  copyBtnText: {
    color: '#7eb8f7',
    fontSize: 12,
    fontWeight: '600',
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  permText: { flex: 1, gap: 2 },
  badge: {
    borderRadius: 100,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
  },
  badgeText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  err: { color: '#ff5252', fontSize: 13 },
});
