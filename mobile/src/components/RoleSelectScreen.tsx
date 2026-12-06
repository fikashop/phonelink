import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { normalizeServerUrl, savePendingInvite } from '@/lib/storage';
import { getClientConfig } from '@/lib/link';

export function RoleSelectScreen() {
  const theme = useTheme();
  const { chooseRole, session } = useSession();
  const [serverUrl, setServerUrl] = useState(session.serverUrl || 'http://192.168.1.50:7842');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const continueAsClient = async (overrideServer?: string) => {
    const clean = normalizeServerUrl(overrideServer ?? serverUrl);
    if (!clean) {
      setError('Enter your PhoneLink server address first (e.g. https://your-server.com or http://192.168.1.50:7842)');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.getInfo(clean);

      // If the native module already holds a valid pairing for this server, auto-recover.
      const nativeConfig = getClientConfig();
      if (nativeConfig.registered && nativeConfig.deviceToken && nativeConfig.deviceId && nativeConfig.wsUrl) {
        let nativeServerUrl = '';
        try {
          const url = new URL(nativeConfig.wsUrl);
          nativeServerUrl = `${url.protocol.replace('ws', 'http')}//${url.host}`;
        } catch {
          nativeServerUrl = '';
        }
        if (nativeServerUrl && nativeServerUrl === clean) {
          await chooseRole('client', clean);
          return;
        }
      }

      await chooseRole('client', clean);
    } catch (e) {
      setError(`Cannot reach server at ${clean}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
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

  const onBarcode = async (result: BarcodeScanningResult) => {
    if (scanned) return;
    setScanned(true);
    setScannerOpen(false);
    try {
      const parsed = JSON.parse(result.data) as {
        type?: string;
        serverUrl?: string;
        inviteToken?: string;
      };
      if (parsed.type === 'phonelink-admin-invite' && parsed.serverUrl && parsed.inviteToken) {
        const clean = normalizeServerUrl(parsed.serverUrl);
        setServerUrl(clean);
        await savePendingInvite(parsed.inviteToken);
        await continueAsClient(clean);
        return;
      }
    } catch {
      // ignore invalid JSON QR
    }
    setError('Invalid Admin QR code. Scan the QR generated in PhoneLink Admin.');
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <ThemedText type="title">PhoneLink</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Register this phone as a managed client.
          </ThemedText>

          <ThemedView type="backgroundElement" style={styles.card}>
            <ThemedText type="smallBold">Server Address</ThemedText>
            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="https://phonelink.example.com"
              placeholderTextColor="#8e8e93"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <ThemedText type="small" themeColor="textSecondary">
              Supports LAN (http://IP:7842) or Internet (https://domain).
            </ThemedText>
          </ThemedView>

          {error ? (
            <ThemedView style={styles.errBox}>
              <ThemedText style={styles.errText}>{error}</ThemedText>
            </ThemedView>
          ) : null}

          <Pressable
            disabled={busy}
            onPress={() => void openScanner()}
            style={({ pressed }) => [styles.roleCard, styles.scanCard, pressed && styles.pressed]}>
            <ThemedText style={styles.roleTitle}>Scan Admin QR Code</ThemedText>
            <ThemedText style={styles.roleDesc}>
              Scan the QR code generated on PhoneLink Admin to auto-fill the server and prepare linking.
            </ThemedText>
          </Pressable>

          <Pressable
            disabled={busy}
            onPress={() => void continueAsClient()}
            style={({ pressed }) => [styles.roleCard, styles.clientCard, pressed && styles.pressed]}>
            <ThemedText style={styles.roleTitle}>Continue with Server Address</ThemedText>
            <ThemedText style={styles.roleDesc}>
              Connect this phone to your administrator. You will review permissions, scan the Admin QR (or copy your token), then this phone stays on a simple Time Clock screen.
            </ThemedText>
          </Pressable>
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
                onBarcodeScanned={scanned ? undefined : (res) => void onBarcode(res)}
              />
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
  scroll: {
    padding: Spacing.four,
    gap: Spacing.three,
  },
  card: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  input: {
    backgroundColor: 'rgba(128,128,128,0.14)',
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    fontSize: 15,
  },
  roleCard: {
    borderRadius: Spacing.three,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  scanCard: {
    backgroundColor: '#247a47',
  },
  clientCard: {
    backgroundColor: '#1f5f99',
  },
  roleTitle: {
    color: '#ffffff',
    fontSize: 19,
    fontWeight: '700',
  },
  roleDesc: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 13,
    lineHeight: 19,
  },
  errBox: {
    backgroundColor: 'rgba(229,57,53,0.15)',
    borderRadius: Spacing.two,
    padding: Spacing.three,
  },
  errText: {
    color: '#ff5252',
    fontSize: 13,
  },
  pressed: { opacity: 0.75 },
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
});
