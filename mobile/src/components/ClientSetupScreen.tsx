import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { api } from '@/lib/api';
import { buildDeviceMeta } from '@/lib/deviceMeta';
import { readNativeGrants, requestLocationPermissions, requestMicrophonePermission, getClientConfig } from '@/lib/link';
import { useSession } from '@/lib/session';
import { DEFAULT_SERVER_URL, httpToWsUrl, savePendingPairing, clearPendingPairing } from '@/lib/storage';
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
  } | null>(() =>
    session.pendingPairingId && session.pendingPairingToken
      ? {
          pairingId: session.pendingPairingId,
          pairingToken: session.pendingPairingToken,
          deviceId: '',
        }
      : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loadingToken, setLoadingToken] = useState(false);
  const [copied, setCopied] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [linkingInvite, setLinkingInvite] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const wsRef = useRef<WebSocket | null>(null);

  const refreshGrants = useCallback(() => {
    setGrants(readNativeGrants());
  }, []);

  const copyToken = async () => {
    if (!pairing?.pairingToken) return;
    await Clipboard.setStringAsync(pairing.pairingToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshGrants();
    });
    return () => sub.remove();
  }, [refreshGrants]);

  const startPairing = useCallback(async () => {
    if (!session.serverUrl) return;
    setLoadingToken(true);
    setError(null);
    try {
      const res = await api.initPairing(session.serverUrl, buildDeviceMeta());
      setPairing({
        pairingId: res.pairingId,
        pairingToken: res.pairingToken,
        deviceId: res.deviceId,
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
      setError(e instanceof Error ? e.message : 'Failed to initialize pairing token');
    } finally {
      setLoadingToken(false);
    }
  }, [session.serverUrl, setClientPairedSession]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return startPairing();
      return undefined;
    });
    return () => {
      active = false;
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [startPairing]);

  // Polling backup in case WS is interrupted while switching to Settings
  useEffect(() => {
    if (!pairing || !session.serverUrl) return;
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

  const handleAdminQrScanned = async (result: BarcodeScanningResult) => {
    if (scanned || linkingInvite) return;
    setScanned(true);
    setLinkingInvite(true);
    setError(null);

    const targetServer = DEFAULT_SERVER_URL;
    let inviteToken = result.data.trim();
    try {
      const parsed = JSON.parse(result.data) as {
        type?: string;
        serverUrl?: string;
        inviteToken?: string;
      };
      if (parsed.type === 'phonelink-admin-invite' && parsed.inviteToken) {
        inviteToken = parsed.inviteToken.trim();
      }
    } catch {
      // Fallback: treat raw QR payload as inviteToken for current serverUrl
    }

    try {
      const res = await api.acceptAdminInvite(
        targetServer,
        inviteToken,
        buildDeviceMeta(),
        pairing?.deviceId || undefined,
      );
      setScannerOpen(false);
      await clearPendingPairing();
      await setClientPairedSession(targetServer, res.deviceId, res.deviceToken, res.adminEmail);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to link with Admin QR');
      setScannerOpen(false);
      setScanned(false);
    } finally {
      setLinkingInvite(false);
    }
  };

  const openScanner = async () => {
    setError(null);
    setScanned(false);
    if (!cameraPermission?.granted) {
      const res = await requestCameraPermission();
      if (!res.granted) {
        setError('Camera permission is required to scan the Admin QR code.');
        return;
      }
    }
    setScannerOpen(true);
  };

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
      setError('No native pairing found. Scan the Admin QR or paste your token on Admin.');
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
                Change Server
              </ThemedText>
            </Pressable>
          </ThemedView>

          <ThemedText type="small" themeColor="textSecondary">
            1. Grant the permissions below, then scan the QR code shown in the Admin app — or copy your token below and paste it into the Admin app.
          </ThemedText>

          <ThemedView type="backgroundElement" style={styles.card}>
            <ThemedText type="smallBold">Link to Administrator</ThemedText>
            {session.pendingInviteToken ? (
              <Pressable
                disabled={linkingInvite}
                onPress={() =>
                  void handleAdminQrScanned({
                    type: 'qr',
                    data: session.pendingInviteToken || '',
                  } as BarcodeScanningResult)
                }
                style={[styles.scanBtn, { backgroundColor: '#247a47' }]}>
                <ThemedText style={styles.badgeText}>
                  {linkingInvite ? 'Linking…' : 'Complete Link from Scanned Admin QR'}
                </ThemedText>
              </Pressable>
            ) : null}
            <Pressable
              disabled={linkingInvite}
              onPress={() => void openScanner()}
              style={styles.scanBtn}>
              <ThemedText style={styles.badgeText}>
                {linkingInvite ? 'Linking…' : 'Scan Admin QR Code'}
              </ThemedText>
            </Pressable>

            <ThemedText type="small" themeColor="textSecondary">
              Or copy this pairing token and paste it in the Admin app:
            </ThemedText>

            {pairing ? (
              <ThemedView type="backgroundElement" style={styles.tokenRow}>
                <ThemedText type="small" themeColor="textSecondary" selectable style={styles.tokenText}>
                  {pairing.pairingToken}
                </ThemedText>
                <Pressable onPress={() => void copyToken()} style={styles.copyBtn} hitSlop={8}>
                  <ThemedText style={styles.copyBtnText}>{copied ? '✓ Copied' : '⎘ Copy'}</ThemedText>
                </Pressable>
              </ThemedView>
            ) : (
              <ThemedText type="small" themeColor="textSecondary">
                {loadingToken ? 'Generating pairing token…' : 'Token unavailable'}
              </ThemedText>
            )}

            <View style={styles.actionRow}>
              <Pressable onPress={() => void startPairing()} style={styles.refreshBtn}>
                <ThemedText style={styles.badgeText}>Refresh Token</ThemedText>
              </Pressable>
              <Pressable onPress={restoreFromNative} style={[styles.refreshBtn, styles.restoreBtn]}>
                <ThemedText style={styles.badgeText}>Restore Native</ThemedText>
              </Pressable>
            </View>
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
            title="Microphone"
            hint="Required to stream device audio during screen mirroring"
            granted={grants.microphone}
            onPress={() => {
              void requestMicrophonePermission().then(refreshGrants);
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

        <Modal
          visible={scannerOpen}
          animationType="slide"
          onRequestClose={() => setScannerOpen(false)}>
          <View style={styles.scannerRoot}>
            <SafeAreaView style={styles.scannerSafe}>
              <View style={styles.scannerHeader}>
                <ThemedText type="subtitle" style={styles.scannerTitle}>
                  Scan Admin QR Code
                </ThemedText>
                <Pressable onPress={() => setScannerOpen(false)}>
                  <ThemedText style={styles.scannerClose}>Cancel</ThemedText>
                </Pressable>
              </View>
              <CameraView
                style={styles.camera}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={scanned ? undefined : (res) => void handleAdminQrScanned(res)}
              />
              <ThemedText style={styles.scannerHint}>
                Point camera at the QR code generated in PhoneLink Admin
              </ThemedText>
            </SafeAreaView>
          </View>
        </Modal>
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
  card: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two + 2,
  },
  scanBtn: {
    backgroundColor: '#34c759',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.three,
    alignItems: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    justifyContent: 'center',
  },
  refreshBtn: {
    backgroundColor: '#3c87f7',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
    borderRadius: 100,
  },
  restoreBtn: {
    backgroundColor: '#6b7280',
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
    backgroundColor: 'rgba(128,128,128,0.12)',
  },
  tokenText: {
    fontFamily: 'monospace',
    fontSize: 12,
    flex: 1,
  },
  copyBtn: {
    backgroundColor: '#2a3a52',
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: Spacing.one + 2,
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
  scannerRoot: { flex: 1, backgroundColor: '#000000' },
  scannerSafe: { flex: 1 },
  scannerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing.four,
  },
  scannerTitle: { color: '#ffffff' },
  scannerClose: { color: '#7eb8f7', fontSize: 16, fontWeight: '600' },
  camera: { flex: 1 },
  scannerHint: {
    color: '#ffffff',
    textAlign: 'center',
    padding: Spacing.four,
    fontSize: 14,
  },
});
