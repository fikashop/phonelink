import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function ScanQrScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useSession();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [alias, setAlias] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const claim = async (pairingToken: string, targetServer?: string) => {
    const srv = targetServer || session.serverUrl;
    if (!session.adminToken || !srv) {
      setError('Admin session missing');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.claimPairing(srv, session.adminToken, pairingToken.trim(), alias.trim() || undefined);
      router.replace({ pathname: '/device/[id]', params: { id: res.device.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to link client phone');
      setScanned(false);
    } finally {
      setBusy(false);
    }
  };

  const onBarcode = (result: BarcodeScanningResult) => {
    if (scanned || busy) return;
    setScanned(true);
    try {
      const parsed = JSON.parse(result.data) as {
        type?: string;
        pairingToken?: string;
        serverUrl?: string;
      };
      if (parsed.type === 'phonelink-pair' && parsed.pairingToken) {
        void claim(parsed.pairingToken, parsed.serverUrl);
        return;
      }
    } catch {
      // Fallback: treat raw QR text as pairing token
    }
    void claim(result.data);
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.topRow}>
            <ThemedText type="subtitle">Link Client Phone</ThemedText>
            <Pressable onPress={() => router.back()}>
              <ThemedText type="small" style={styles.link}>
                Back
              </ThemedText>
            </Pressable>
          </View>

          <TextInput
            style={[styles.input, { color: theme.text }]}
            value={alias}
            onChangeText={setAlias}
            placeholder="Optional phone name (e.g. Delivery Phone 1)"
            placeholderTextColor="#8e8e93"
          />

          <View style={styles.cameraWrap}>
            {!permission ? (
              <ThemedText type="small">Checking camera permission…</ThemedText>
            ) : !permission.granted ? (
              <View style={styles.permBox}>
                <ThemedText type="small" themeColor="textSecondary">
                  Camera permission is needed to scan the Client QR code.
                </ThemedText>
                <Pressable onPress={() => void requestPermission()} style={styles.primaryBtn}>
                  <ThemedText style={styles.btnText}>Allow Camera</ThemedText>
                </Pressable>
              </View>
            ) : (
              <CameraView
                style={styles.camera}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={scanned ? undefined : onBarcode}
              />
            )}
          </View>

          {error ? <ThemedText style={styles.err}>{error}</ThemedText> : null}

          <ThemedView type="backgroundElement" style={styles.card}>
            <ThemedText type="smallBold">Manual Token Fallback</ThemedText>
            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={manualToken}
              onChangeText={setManualToken}
              placeholder="Paste pairing token"
              placeholderTextColor="#8e8e93"
              autoCapitalize="none"
            />
            <Pressable
              disabled={busy || !manualToken.trim()}
              onPress={() => void claim(manualToken)}
              style={styles.primaryBtn}>
              <ThemedText style={styles.btnText}>{busy ? 'Linking…' : 'Link Device'}</ThemedText>
            </Pressable>
          </ThemedView>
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
  input: {
    backgroundColor: 'rgba(128,128,128,0.14)',
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    fontSize: 15,
  },
  cameraWrap: {
    height: 300,
    borderRadius: Spacing.three,
    overflow: 'hidden',
    backgroundColor: '#11151d',
    justifyContent: 'center',
    alignItems: 'center',
  },
  camera: { width: '100%', height: '100%' },
  permBox: { padding: Spacing.four, gap: Spacing.three, alignItems: 'center' },
  card: { borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  primaryBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two + 4,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
  },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  err: { color: '#ff5252', fontSize: 13 },
});
