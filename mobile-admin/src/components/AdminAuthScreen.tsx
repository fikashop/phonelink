import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DEFAULT_SERVER_URL } from '@/lib/storage';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 12;

export function AdminAuthScreen() {
  const theme = useTheme();
  const { setAdminSession, resetSession } = useSession();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  const confirmRef = useRef<TextInput>(null);

  const focusConfirmPassword = useCallback(() => {
    confirmRef.current?.focus();
  }, []);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
  };

  const validate = (): string | null => {
    const cleanEmail = email.trim();
    if (!EMAIL_RE.test(cleanEmail)) return 'Enter a valid email address.';
    if (!password) return 'Enter your password.';
    if (mode === 'register') {
      if (!name.trim()) return 'Enter your full name.';
      if (password.length < MIN_PASSWORD_LENGTH) {
        return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
      }
      if (confirmPassword !== password) return 'Passwords do not match.';
    }
    return null;
  };

  const submit = async () => {
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === 'register'
          ? await api.registerAdmin(DEFAULT_SERVER_URL, { email: email.trim(), name: name.trim(), password })
          : await api.loginAdmin(DEFAULT_SERVER_URL, { email: email.trim(), password });
      await setAdminSession(DEFAULT_SERVER_URL, res.token, res.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const passwordField = (
    label: string,
    value: string,
    onChangeText: (v: string) => void,
    placeholder: string,
    visible: boolean,
    onToggle: () => void,
    ref?: React.RefObject<TextInput | null>,
    returnKeyType: 'next' | 'done' = 'done',
    submitBehavior: 'password' | 'submit' = 'submit',
    autoComplete?: 'password' | 'new-password',
  ) => (
    <>
      <ThemedText type="smallBold">{label}</ThemedText>
      <View style={styles.passwordRow}>
        <TextInput
          ref={ref}
          style={[styles.input, styles.passwordInput, { color: theme.text }]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#8e8e93"
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType={returnKeyType}
          onSubmitEditing={
            submitBehavior === 'password' && mode === 'register' ? focusConfirmPassword : () => void submit()
          }
          textContentType={autoComplete === 'new-password' ? 'newPassword' : 'password'}
          autoComplete={autoComplete}
        />
        <Pressable
          onPress={onToggle}
          hitSlop={8}
          style={({ pressed }) => [styles.visibilityBtn, pressed && styles.pressed]}>
          <ThemedText type="small" style={styles.visibilityText}>
            {visible ? 'Hide' : 'Show'}
          </ThemedText>
        </Pressable>
      </View>
    </>
  );

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag">
          <View style={styles.header}>
            <ThemedText type="title" style={styles.brand}>
              PhoneLink <ThemedText style={styles.brandAccent}>Admin</ThemedText>
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary" style={styles.tagline}>
              Central security management for your devices
            </ThemedText>
          </View>

          <View style={styles.switchRow}>
            <Pressable
              onPress={() => switchMode('login')}
              style={[styles.tabBtn, mode === 'login' && styles.tabActive]}>
              <ThemedText style={[styles.tabText, mode === 'login' ? styles.tabTextActive : styles.tabTextInactive]}>
                Sign In
              </ThemedText>
            </Pressable>
            <Pressable
              onPress={() => switchMode('register')}
              style={[styles.tabBtn, mode === 'register' && styles.tabActive]}>
              <ThemedText style={[styles.tabText, mode === 'register' ? styles.tabTextActive : styles.tabTextInactive]}>
                Create Account
              </ThemedText>
            </Pressable>
          </View>

          <ThemedView type="backgroundElement" style={styles.card}>
            {mode === 'register' ? (
              <>
                <ThemedText type="smallBold">Full Name</ThemedText>
                <TextInput
                  style={[styles.input, { color: theme.text }]}
                  value={name}
                  onChangeText={setName}
                  placeholder="Your full name"
                  placeholderTextColor="#8e8e93"
                  autoComplete="name"
                  textContentType="name"
                  returnKeyType="next"
                  onSubmitEditing={() => emailRef.current?.focus()}
                />
              </>
            ) : null}

            <ThemedText type="smallBold">Email</ThemedText>
            <TextInput
              ref={emailRef}
              style={[styles.input, { color: theme.text }]}
              value={email}
              onChangeText={setEmail}
              placeholder="you@company.com"
              placeholderTextColor="#8e8e93"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />

            {passwordField(
              'Password',
              password,
              setPassword,
              mode === 'register' ? 'Create a password' : 'Your password',
              showPassword,
              () => setShowPassword((v) => !v),
              passwordRef,
              mode === 'register' ? 'next' : 'done',
              'password',
              mode === 'register' ? 'new-password' : 'password',
            )}

            {mode === 'register' ? (
              <>
                {passwordField(
                  'Confirm Password',
                  confirmPassword,
                  setConfirmPassword,
                  'Repeat your password',
                  showConfirm,
                  () => setShowConfirm((v) => !v),
                  confirmRef,
                  'done',
                  'submit',
                  'new-password',
                )}
                <ThemedText type="small" themeColor="textSecondary">
                  Use at least {MIN_PASSWORD_LENGTH} characters.
                </ThemedText>
              </>
            ) : null}

            {error ? (
              <View style={styles.errBox}>
                <ThemedText style={styles.errText}>{error}</ThemedText>
              </View>
            ) : null}

            <Pressable
              disabled={busy}
              onPress={() => void submit()}
              style={({ pressed }) => [
                styles.primaryBtn,
                busy && styles.primaryBtnBusy,
                pressed && styles.pressed,
              ]}>
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <ThemedText style={styles.primaryText}>
                  {mode === 'register' ? 'Create Admin Account' : 'Sign In'}
                </ThemedText>
              )}
            </Pressable>
          </ThemedView>

          <ThemedText type="small" themeColor="textSecondary" style={styles.secureNote}>
            Secure connection to phonelink.fikashop.app
          </ThemedText>
          <Pressable onPress={() => void resetSession()} hitSlop={8} style={styles.resetBtn}>
            <ThemedText type="small" style={styles.resetText}>
              Reset app data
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
    flexGrow: 1,
    padding: Spacing.four,
    paddingTop: Spacing.five + Spacing.four,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
  },
  header: { alignItems: 'center', gap: Spacing.one + 2, marginBottom: Spacing.two },
  brand: { fontSize: 30, fontWeight: '800', textAlign: 'center' },
  brandAccent: { color: '#3c87f7' },
  tagline: { textAlign: 'center' },
  switchRow: { flexDirection: 'row', gap: Spacing.two },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.two + 3,
    borderRadius: Spacing.two,
    backgroundColor: 'rgba(128,128,128,0.16)',
  },
  tabActive: { backgroundColor: '#3c87f7' },
  tabText: { fontWeight: '700', fontSize: 15 },
  tabTextActive: { color: '#ffffff' },
  tabTextInactive: { color: '#8e8e93' },
  card: {
    borderRadius: Spacing.three + 4,
    padding: Spacing.four,
    gap: Spacing.two + 2,
    borderWidth: 1,
    borderColor: 'rgba(128,128,128,0.18)',
  },
  input: {
    backgroundColor: 'rgba(128,128,128,0.14)',
    borderRadius: Spacing.two,
    borderWidth: 1,
    borderColor: 'rgba(128,128,128,0.22)',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 4,
    fontSize: 16,
  },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  passwordInput: { flex: 1 },
  visibilityBtn: { paddingVertical: Spacing.two, paddingHorizontal: Spacing.one },
  visibilityText: { color: '#3c87f7', fontWeight: '700' },
  errBox: {
    backgroundColor: 'rgba(229,57,53,0.14)',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
  },
  errText: { color: '#ff5252', fontSize: 13, fontWeight: '600' },
  primaryBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.three + 2,
    alignItems: 'center',
    marginTop: Spacing.two,
  },
  primaryBtnBusy: { opacity: 0.65 },
  primaryText: { color: '#ffffff', fontWeight: '700', fontSize: 16 },
  secureNote: { textAlign: 'center' },
  resetBtn: { alignSelf: 'center', paddingVertical: Spacing.one },
  resetText: { color: '#8e8e93', textDecorationLine: 'underline' },
  pressed: { opacity: 0.75 },
});
