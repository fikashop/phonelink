import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { api } from '@/lib/api';
import { readClientServiceStatus, readNativeGrants, requestLocationPermissions, requestMicrophonePermission } from '@/lib/link';
import { useSession } from '@/lib/session';
import PhoneLink, { type GrantsStatus } from '@/native/phonelink';

/**
 * Permission card shown on the home (clock) screen whenever a needed grant is
 * missing. Device Owner provisioning grants admin/storage/location silently,
 * but accessibility enablement and the battery exemption always need the
 * user, and already-enrolled phones may be missing grants for other reasons.
 * Dismissing hides the card for this app session only — it returns on the
 * next open while anything is still missing.
 */
function PermissionsCard() {
  const [grants, setGrants] = useState<GrantsStatus>(() => readNativeGrants());
  const [dismissed, setDismissed] = useState(false);

  const refresh = useCallback(() => setGrants(readNativeGrants()), []);

  // Initial grants come from the useState initializer above; only re-read
  // when the app returns to the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const missing: { key: string; label: string; action: () => void }[] = [];
  if (!grants.admin) {
    missing.push({ key: 'admin', label: 'Device Admin', action: () => { void PhoneLink.requestAdmin(); } });
  }
  if (!grants.storage) {
    missing.push({ key: 'storage', label: 'File Access', action: () => { void PhoneLink.requestStorageAccess(); } });
  }
  if (!grants.accessibility) {
    missing.push({ key: 'accessibility', label: 'Accessibility', action: () => PhoneLink.openAccessibilitySettings() });
  }
  if (!grants.location) {
    missing.push({
      key: 'location',
      label: 'Location',
      action: () => { void requestLocationPermissions().then(refresh); },
    });
  } else if (!grants.backgroundLocation) {
    missing.push({
      key: 'backgroundLocation',
      label: 'Background Location',
      action: () => { void requestLocationPermissions().then(refresh); },
    });
  }
  if (!grants.batteryUnrestricted) {
    missing.push({
      key: 'battery',
      label: 'Battery Unrestricted',
      action: () => { void PhoneLink.requestIgnoreBatteryOptimizations(); },
    });
  }

  if (!grants.microphone) {
    missing.push({
      key: 'microphone',
      label: 'Microphone',
      action: () => { void requestMicrophonePermission().then(refresh); },
    });
  }

  if (dismissed || missing.length === 0) return null;

  return (
    <ThemedView type="backgroundElement" style={styles.permCard}>
      <ThemedText type="smallBold">Allow PhoneLink to access</ThemedText>
      {missing.map((item) => (
        <View key={item.key} style={styles.permCardRow}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.permCardLabel}>
            {item.label}
          </ThemedText>
          <Pressable
            onPress={() => {
              item.action();
            }}
            style={styles.permAllowBtn}>
            <ThemedText style={styles.permAllowText}>Allow</ThemedText>
          </Pressable>
        </View>
      ))}
      <Pressable onPress={() => setDismissed(true)} style={styles.permLaterBtn}>
        <ThemedText type="small" themeColor="textSecondary">
          Later
        </ThemedText>
      </Pressable>
    </ThemedView>
  );
}

/**
 * Registered Client screen: displays ONLY a clean Time Clock while all PhoneLink
 * services run persistently in the native Android foreground service.
 */
export function ClientClockScreen() {
  const { session, resetRole } = useSession();
  const [now, setNow] = useState(() => new Date());
  const [is24h, setIs24h] = useState(false);
  const [techModal, setTechModal] = useState(false);
  const [resetModal, setResetModal] = useState(false);
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const tapCountRef = useRef(0);
  const lastTapRef = useRef(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hours24 = now.getHours();
  const hours = is24h ? hours24 : hours24 % 12 || 12;
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const ampm = hours24 >= 12 ? 'PM' : 'AM';
  const dateText = now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const handleDateTap = () => {
    const t = Date.now();
    if (t - lastTapRef.current > 2000) {
      tapCountRef.current = 0;
    }
    lastTapRef.current = t;
    tapCountRef.current += 1;
    if (tapCountRef.current >= 10) {
      tapCountRef.current = 0;
      setTechModal(true);
    }
  };

  const openReset = useCallback(() => {
    setTechModal(false);
    setResetError(null);
    setResetPassword('');
    setResetModal(true);
  }, []);

  const confirmReset = useCallback(async () => {
    setResetError(null);
    const { serverUrl, clientDeviceToken, clientAdminEmail } = session;
    if (!serverUrl || !clientDeviceToken) {
      setResetError('This device is not linked to a server.');
      return;
    }
    if (!resetPassword) {
      setResetError('Enter the linked administrator password.');
      return;
    }
    setResetBusy(true);
    try {
      let email = clientAdminEmail;
      if (!email) {
        const me = await api.checkDeviceRegistration(serverUrl, clientDeviceToken);
        email = me.adminEmail;
      }
      if (!email) throw new Error('No linked administrator found for this device.');
      // Verify the linked administrator's account password before resetting.
      await api.loginAdmin(serverUrl, { email, password: resetPassword });
      setResetModal(false);
      setResetPassword('');
      await resetRole();
    } catch (e) {
      setResetError(e instanceof Error ? e.message : 'Could not verify administrator password');
    } finally {
      setResetBusy(false);
    }
  }, [session, resetPassword, resetRole]);

  const svc = techModal ? readClientServiceStatus() : null;
  const grants = techModal ? readNativeGrants() : null;

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safe}>
        <Pressable onPress={() => setIs24h((v) => !v)} style={styles.clockCenter}>
          <View style={styles.timeRow}>
            <ThemedText style={styles.timeText}>
              {String(hours).padStart(2, '0')}:{minutes}
            </ThemedText>
            <View style={styles.rightCol}>
              <ThemedText style={styles.secondsText}>{seconds}</ThemedText>
              {!is24h ? <ThemedText style={styles.ampmText}>{ampm}</ThemedText> : null}
            </View>
          </View>
          <Pressable onPress={handleDateTap}>
            <ThemedText style={styles.dateText}>{dateText}</ThemedText>
          </Pressable>
        </Pressable>
      </SafeAreaView>

      <PermissionsCard />

      <Modal visible={techModal} transparent animationType="fade" onRequestClose={() => setTechModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ThemedText type="subtitle" style={styles.modalTitle}>
              Service Status
            </ThemedText>
            <ThemedText style={styles.modalLine}>
              Background service: {svc?.running ? 'Running' : 'Stopped'}
            </ThemedText>
            <ThemedText style={styles.modalLine}>
              Server link: {svc?.wsConnected ? 'Connected' : svc?.lastError || 'Reconnecting'}
            </ThemedText>
            <ThemedText style={styles.modalLine}>
              Admin: {grants?.admin ? 'Yes' : 'No'} · Owner: {grants?.deviceOwner ? 'Yes' : 'No'}
            </ThemedText>
            <ThemedText style={styles.modalLine}>
              Files: {grants?.storage ? 'Yes' : 'No'} · Accessibility: {grants?.accessibility ? 'Yes' : 'No'} · Mic: {grants?.microphone ? 'Yes' : 'No'}
            </ThemedText>
            <ThemedText style={styles.modalLine}>
              Location: {grants?.location ? 'Yes' : 'No'} · BG: {grants?.backgroundLocation ? 'Yes' : 'No'}
            </ThemedText>
            <View style={styles.modalActions}>
              <Pressable onPress={() => setTechModal(false)} style={styles.closeBtn}>
                <ThemedText style={styles.btnText}>Close</ThemedText>
              </Pressable>
              <Pressable onPress={openReset} style={styles.resetBtn}>
                <ThemedText style={styles.btnText}>Reset Device</ThemedText>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={resetModal} transparent animationType="fade" onRequestClose={() => setResetModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ThemedText type="subtitle" style={styles.modalTitle}>
              Reset Device
            </ThemedText>
            <ThemedText style={styles.modalLine}>
              Enter the password for the administrator linked to this phone
              {session.clientAdminEmail ? ` (${session.clientAdminEmail})` : ''}. This removes the link on this phone.
            </ThemedText>
            <TextInput
              style={styles.input}
              value={resetPassword}
              onChangeText={setResetPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Administrator password"
              placeholderTextColor="#8e8e93"
              editable={!resetBusy}
            />
            {resetError ? <ThemedText style={styles.errorText}>{resetError}</ThemedText> : null}
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => {
                  setResetModal(false);
                  setResetPassword('');
                  setResetError(null);
                }}
                disabled={resetBusy}
                style={styles.closeBtn}>
                <ThemedText style={styles.btnText}>Cancel</ThemedText>
              </Pressable>
              <Pressable onPress={() => void confirmReset()} disabled={resetBusy} style={styles.resetBtn}>
                {resetBusy ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <ThemedText style={styles.btnText}>Confirm Reset</ThemedText>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#05070a',
  },
  safe: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  clockCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
  },
  timeText: {
    color: '#f5f7fa',
    fontSize: 82,
    fontWeight: '200',
    lineHeight: 92,
    letterSpacing: -2,
    fontVariant: ['tabular-nums'],
  },
  rightCol: {
    paddingBottom: 12,
    gap: 2,
  },
  secondsText: {
    color: '#8b95a5',
    fontSize: 28,
    fontWeight: '300',
    fontVariant: ['tabular-nums'],
  },
  ampmText: {
    color: '#4ea1ff',
    fontSize: 16,
    fontWeight: '600',
  },
  dateText: {
    marginTop: 14,
    color: '#8b95a5',
    fontSize: 17,
    fontWeight: '400',
    letterSpacing: 0.5,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  modalCard: {
    backgroundColor: '#151922',
    borderRadius: Spacing.three,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  modalTitle: { color: '#ffffff' },
  modalLine: { color: '#c8d0dc', fontSize: 13 },
  input: {
    backgroundColor: '#0d1117',
    borderColor: '#2a3342',
    borderWidth: 1,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    color: '#f5f7fa',
    fontSize: 15,
  },
  errorText: { color: '#ff6b6b', fontSize: 13 },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  closeBtn: {
    backgroundColor: '#2a3342',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
  },
  resetBtn: {
    backgroundColor: '#c62828',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
  },
  btnText: { color: '#ffffff', fontWeight: '600', fontSize: 13 },
  permCard: {
    position: 'absolute',
    left: Spacing.three,
    right: Spacing.three,
    bottom: Spacing.four,
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  permCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  permCardLabel: { flex: 1 },
  permAllowBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: 100,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
  },
  permAllowText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  permLaterBtn: { alignSelf: 'flex-end', paddingVertical: Spacing.one },
});
