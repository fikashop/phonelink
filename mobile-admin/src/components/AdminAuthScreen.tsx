import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

export function AdminAuthScreen() {
  const theme = useTheme();
  const { session, setAdminSession, resetSession } = useSession();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [serverUrlDraft, setServerUrlDraft] = useState(() => ({
    sessionServerUrl: session.serverUrl,
    value: session.serverUrl || 'http://192.168.1.6:7842',
  }));
  const serverUrl =
    serverUrlDraft.sessionServerUrl === session.serverUrl
      ? serverUrlDraft.value
      : session.serverUrl || 'http://192.168.1.6:7842';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === 'register'
          ? await api.registerAdmin(serverUrl, { email: email.trim(), name: name.trim(), password })
          : await api.loginAdmin(serverUrl, { email: email.trim(), password });
      await setAdminSession(serverUrl, res.token, res.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.topRow}>
            <ThemedText type="subtitle">PhoneLink Admin</ThemedText>
            <Pressable onPress={() => void resetSession()}>
              <ThemedText type="small" style={styles.link}>
                Reset
              </ThemedText>
            </Pressable>
          </View>

          <View style={styles.switchRow}>
            <Pressable
              onPress={() => setMode('login')}
              style={[styles.tabBtn, mode === 'login' && styles.tabActive]}>
              <ThemedText style={styles.tabText}>Sign In</ThemedText>
            </Pressable>
            <Pressable
              onPress={() => setMode('register')}
              style={[styles.tabBtn, mode === 'register' && styles.tabActive]}>
              <ThemedText style={styles.tabText}>Create Account</ThemedText>
            </Pressable>
          </View>

          <ThemedView type="backgroundElement" style={styles.card}>
            <ThemedText type="smallBold">Server URL</ThemedText>
            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={serverUrl}
              onChangeText={(value) =>
                setServerUrlDraft({ sessionServerUrl: session.serverUrl, value })
              }
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            {mode === 'register' ? (
              <>
                <ThemedText type="smallBold">Full Name</ThemedText>
                <TextInput
                  style={[styles.input, { color: theme.text }]}
                  value={name}
                  onChangeText={setName}
                  placeholder="Admin Name"
                  placeholderTextColor="#8e8e93"
                />
              </>
            ) : null}
            <ThemedText type="smallBold">Email</ThemedText>
            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={email}
              onChangeText={setEmail}
              placeholder="admin@example.com"
              placeholderTextColor="#8e8e93"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
            />
            <ThemedText type="smallBold">Password</ThemedText>
            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor="#8e8e93"
              secureTextEntry
            />

            {error ? <ThemedText style={styles.err}>{error}</ThemedText> : null}

            <Pressable disabled={busy} onPress={() => void submit()} style={styles.primaryBtn}>
              <ThemedText style={styles.primaryText}>
                {busy ? 'Please wait…' : mode === 'register' ? 'Create Admin Account' : 'Sign In'}
              </ThemedText>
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
  switchRow: { flexDirection: 'row', gap: Spacing.two },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.two + 2,
    borderRadius: Spacing.two,
    backgroundColor: 'rgba(128,128,128,0.18)',
  },
  tabActive: { backgroundColor: '#3c87f7' },
  tabText: { color: '#ffffff', fontWeight: '700' },
  card: { borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  input: {
    backgroundColor: 'rgba(128,128,128,0.14)',
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    fontSize: 15,
  },
  primaryBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.three,
    alignItems: 'center',
    marginTop: Spacing.two,
  },
  primaryText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
  err: { color: '#ff5252', fontSize: 13 },
});
