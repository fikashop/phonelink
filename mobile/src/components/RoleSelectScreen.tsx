import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { normalizeServerUrl } from '@/lib/storage';
import { getClientConfig, startNativeClientService } from '@/lib/link';

export function RoleSelectScreen() {
  const theme = useTheme();
  const { chooseRole, session } = useSession();
  const [serverUrl, setServerUrl] = useState(session.serverUrl || 'http://192.168.1.50:7842');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const select = async (role: 'client' | 'admin') => {
    const clean = normalizeServerUrl(serverUrl);
    if (!clean) {
      setError('Enter your PhoneLink server address first (e.g. https://your-server.com or http://192.168.1.50:7842)');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.getInfo(clean);
      
      if (role === 'client') {
        // Check if device is already paired in native storage
        const nativeConfig = getClientConfig();
        if (nativeConfig.registered && nativeConfig.deviceToken && nativeConfig.deviceId && nativeConfig.wsUrl) {
          // Extract server URL from native wsUrl to verify it matches
          let nativeServerUrl = '';
          try {
            const wsUrl = nativeConfig.wsUrl || '';
            const url = new URL(wsUrl);
            nativeServerUrl = `${url.protocol.replace('ws', 'http')}//${url.host}`;
          } catch {
            nativeServerUrl = '';
          }
          
          // If server matches, auto-recover and skip QR
          if (nativeServerUrl && nativeServerUrl === clean) {
            await chooseRole('client', clean);
            // The session reload will auto-start the native service
            return;
          }
        }
      }
      
      await chooseRole(role, clean);
    } catch (e) {
      setError(`Cannot reach server at ${clean}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <ThemedText type="title">PhoneLink</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Choose how this device will register on first setup.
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
            onPress={() => void select('client')}
            style={({ pressed }) => [styles.roleCard, styles.clientCard, pressed && styles.pressed]}>
            <ThemedText style={styles.roleTitle}>Continue as Client</ThemedText>
            <ThemedText style={styles.roleDesc}>
              Register this phone for management. Grants device admin, location, files & background services, displays a pairing QR code, then locks into a clean Time Clock screen.
            </ThemedText>
          </Pressable>

          <Pressable
            disabled={busy}
            onPress={() => void select('admin')}
            style={({ pressed }) => [styles.roleCard, styles.adminCard, pressed && styles.pressed]}>
            <ThemedText style={styles.roleTitle}>Continue as Administrator</ThemedText>
            <ThemedText style={styles.roleDesc}>
              Create or sign in to an Admin account, scan Client QR codes to link multiple phones, track locations, mirror screens, browse/delete files, lock or manage devices.
            </ThemedText>
          </Pressable>
        </ScrollView>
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
  clientCard: {
    backgroundColor: '#1f5f99',
  },
  adminCard: {
    backgroundColor: '#2c3e50',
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
});
