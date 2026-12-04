import { Image } from 'expo-image';
import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  type LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type CommandLogItem, type LocationRecord, type ManagedDevice } from '@/lib/api';
import { useSession } from '@/lib/session';
import { httpToWsUrl } from '@/lib/storage';

type TabKey = 'overview' | 'files' | 'location' | 'mirror' | 'security';

type FsEntry = { name: string; path: string; size: number; modified: number; hidden: boolean };
type FsList = { path: string; dirs: FsEntry[]; files: FsEntry[] };

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);

function extOf(name: string) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export default function DeviceControlScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const deviceId = String(id || '');
  const theme = useTheme();
  const router = useRouter();
  const { session } = useSession();
  const token = session.adminToken || '';
  const serverUrl = session.serverUrl;

  const [tab, setTab] = useState<TabKey>('overview');
  const [device, setDevice] = useState<ManagedDevice | null>(null);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [logs, setLogs] = useState<CommandLogItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Overview / toast
  const [toastText, setToastText] = useState('');

  // Files
  const [fsPath, setFsPath] = useState('/storage/emulated/0');
  const [fsData, setFsData] = useState<FsList | null>(null);
  const [preview, setPreview] = useState<{ title: string; text?: string; imageUri?: string } | null>(null);

  // Mirroring
  const [screenFrame, setScreenFrame] = useState<{ b64: string; width: number; height: number } | null>(null);
  const [screenAudio, setScreenAudio] = useState(false);
  const [remoteText, setRemoteText] = useState('');
  const [mirrorBox, setMirrorBox] = useState({ width: 1, height: 1 });
  const wsRef = useRef<WebSocket | null>(null);

  // Security & MDM
  const [minLength, setMinLength] = useState('6');
  const [pinOnly, setPinOnly] = useState(true);
  const [newLockPin, setNewLockPin] = useState('');
  const [wipeModal, setWipeModal] = useState(false);
  const [wipePassword, setWipePassword] = useState('');

  const loadDetail = useCallback(async () => {
    if (!serverUrl || !token || !deviceId) return;
    try {
      const res = await api.getDeviceDetail(serverUrl, token, deviceId);
      setDevice(res.device);
      setLocations(res.locations);
      setLogs(res.logs);
      if (res.policy?.minLength) setMinLength(String(res.policy.minLength));
      if (res.policy) setPinOnly(Boolean(res.policy.pinOnly));
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : 'Failed to load device');
    }
  }, [serverUrl, token, deviceId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const runCmd = useCallback(
    async <T = unknown,>(cmd: string, args: Record<string, unknown> = {}, confirmPassword?: string): Promise<T | null> => {
      setBusy(true);
      setStatusMsg(null);
      try {
        const res = await api.sendCommand<T>(serverUrl, token, deviceId, cmd, args, confirmPassword);
        setStatusMsg(`${cmd}: ok`);
        void loadDetail();
        return res;
      } catch (e) {
        setStatusMsg(`${cmd} failed: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [serverUrl, token, deviceId, loadDetail],
  );

  const loadFiles = useCallback(
    async (targetPath = fsPath) => {
      const res = await runCmd<FsList>('fs_list', { path: targetPath });
      if (res) {
        setFsPath(res.path);
        setFsData(res);
      }
    },
    [fsPath, runCmd],
  );

  useEffect(() => {
    if (tab === 'files' && !fsData && device?.isOnline) {
      void loadFiles('/storage/emulated/0');
    }
  }, [tab, fsData, device?.isOnline, loadFiles]);

  // Live screen subscription when Mirror tab is active
  useEffect(() => {
    if (tab !== 'mirror' || !serverUrl || !token || !deviceId) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }
    const ws = new WebSocket(httpToWsUrl(serverUrl, `/ws/admin?token=${encodeURIComponent(token)}`));
    wsRef.current = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'subscribe_screen', deviceId }));
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.t === 'screen_frame' && msg.deviceId === deviceId && typeof msg.b64 === 'string') {
          setScreenFrame({ b64: msg.b64, width: msg.width || 360, height: msg.height || 640 });
        }
      } catch {
        // ignore
      }
    };
    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [tab, serverUrl, token, deviceId]);

  const openFile = async (file: FsEntry) => {
    const ext = extOf(file.name);
    if (IMAGE_EXTS.has(ext)) {
      const chunk = await runCmd<{ b64: string }>('fs_chunk', { path: file.path, start: 0, length: 2 * 1024 * 1024 });
      if (chunk?.b64) {
        setPreview({ title: file.name, imageUri: `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${chunk.b64}` });
      }
      return;
    }
    const read = await runCmd<{ text: string; truncated: boolean }>('fs_read', { path: file.path, maxBytes: 128 * 1024 });
    if (read) {
      setPreview({
        title: file.name,
        text: read.truncated ? `${read.text}\n\n[truncated]` : read.text,
      });
    }
  };

  const confirmDelete = (entry: FsEntry) => {
    Alert.alert('Delete on client phone?', `Delete ${entry.name}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void runCmd('fs_delete', { path: entry.path }).then(() => loadFiles(fsPath));
        },
      },
    ]);
  };

  const onMirrorLayout = (e: LayoutChangeEvent) => {
    setMirrorBox({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height });
  };

  const onMirrorTap = (evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    const nx = Math.max(0, Math.min(1, evt.nativeEvent.locationX / Math.max(1, mirrorBox.width)));
    const ny = Math.max(0, Math.min(1, evt.nativeEvent.locationY / Math.max(1, mirrorBox.height)));
    void runCmd('tap', { x: nx, y: ny, normalized: true });
  };

  const grants = device?.grants || {};

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()}>
            <ThemedText style={styles.link}>← Devices</ThemedText>
          </Pressable>
          <ThemedText type="smallBold" numberOfLines={1} style={styles.headerTitle}>
            {device?.alias || device?.model || 'Device'}
          </ThemedText>
          <View style={[styles.pill, { backgroundColor: device?.isOnline ? '#34c759' : '#6c757d' }]}>
            <ThemedText style={styles.pillText}>{device?.isOnline ? 'Online' : 'Offline'}</ThemedText>
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabBar} contentContainerStyle={styles.tabBarContent}>
          {(['overview', 'files', 'location', 'mirror', 'security'] as TabKey[]).map((k) => (
            <Pressable key={k} onPress={() => setTab(k)} style={[styles.tabBtn, tab === k && styles.tabBtnActive]}>
              <ThemedText style={styles.tabText}>{k.toUpperCase()}</ThemedText>
            </Pressable>
          ))}
        </ScrollView>

        {statusMsg ? (
          <View style={styles.banner}>
            <ThemedText style={styles.bannerText}>{statusMsg}</ThemedText>
          </View>
        ) : null}

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {tab === 'overview' ? (
            <>
              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">Device Health & Grants</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Model: {[device?.brand, device?.model, device?.osVersion ? `Android ${device.osVersion}` : null].filter(Boolean).join(' · ')}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Battery: {device?.battery?.level ?? '--'}% {device?.battery?.charging ? '(charging)' : ''} · IP: {device?.ip || '--'}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Admin: {grants.admin ? 'Yes' : 'No'} · Owner: {grants.deviceOwner ? 'Yes' : 'No'} · Files: {grants.storage ? 'Yes' : 'No'} · Access: {grants.accessibility ? 'Yes' : 'No'} · Loc: {grants.location ? 'Yes' : 'No'}
                </ThemedText>
              </ThemedView>

              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">Send Toast to Client Phone</ThemedText>
                <TextInput
                  style={[styles.input, { color: theme.text }]}
                  value={toastText}
                  onChangeText={setToastText}
                  placeholder="Type message to display on phone…"
                  placeholderTextColor="#8e8e93"
                />
                <Pressable
                  disabled={busy || !toastText.trim()}
                  onPress={() => void runCmd('toast', { message: toastText.trim() }).then(() => setToastText(''))}
                  style={styles.primaryBtn}>
                  <ThemedText style={styles.btnText}>Send Toast</ThemedText>
                </Pressable>
              </ThemedView>

              <View style={styles.row}>
                <Pressable disabled={busy} onPress={() => void runCmd('lock')} style={[styles.dangerBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Lock Screen</ThemedText>
                </Pressable>
                <Pressable disabled={busy} onPress={() => void runCmd('wake')} style={[styles.primaryBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Wake</ThemedText>
                </Pressable>
              </View>
              <View style={styles.row}>
                <Pressable disabled={busy} onPress={() => void runCmd('vibrate')} style={[styles.primaryBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Ring Phone</ThemedText>
                </Pressable>
                <Pressable disabled={busy} onPress={() => void runCmd('vibrate_stop')} style={[styles.ghostBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Stop Ring</ThemedText>
                </Pressable>
              </View>

              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">Recent Commands ({logs.length})</ThemedText>
                {logs.slice(0, 8).map((l) => (
                  <ThemedText key={l.id} type="small" themeColor="textSecondary">
                    {new Date(l.createdAt).toLocaleTimeString()} · {l.cmd} → {l.ok ? l.resultSummary || 'ok' : l.error || 'pending'}
                  </ThemedText>
                ))}
              </ThemedView>
            </>
          ) : null}

          {tab === 'files' ? (
            <>
              <View style={styles.row}>
                <Pressable
                  onPress={() => {
                    const parent = fsPath === '/storage/emulated/0' ? fsPath : fsPath.split('/').slice(0, -1).join('/') || '/storage/emulated/0';
                    void loadFiles(parent);
                  }}
                  style={styles.ghostBtn}>
                  <ThemedText style={styles.btnText}>Up</ThemedText>
                </Pressable>
                <Pressable onPress={() => void loadFiles(fsPath)} style={styles.primaryBtn}>
                  <ThemedText style={styles.btnText}>Refresh</ThemedText>
                </Pressable>
              </View>
              <ThemedText type="small" themeColor="textSecondary">{fsPath}</ThemedText>
              {(fsData?.dirs || []).map((dir) => (
                <ThemedView key={dir.path} type="backgroundElement" style={styles.fsRow}>
                  <Pressable onPress={() => void loadFiles(dir.path)} style={styles.flex}>
                    <ThemedText type="smallBold">📁 {dir.name}</ThemedText>
                  </Pressable>
                  <Pressable onPress={() => confirmDelete(dir)} style={styles.delMini}>
                    <ThemedText style={styles.btnText}>Del</ThemedText>
                  </Pressable>
                </ThemedView>
              ))}
              {(fsData?.files || []).map((file) => (
                <ThemedView key={file.path} type="backgroundElement" style={styles.fsRow}>
                  <Pressable onPress={() => void openFile(file)} style={styles.flex}>
                    <ThemedText type="small">{file.name}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">{file.size} B</ThemedText>
                  </Pressable>
                  <Pressable onPress={() => confirmDelete(file)} style={styles.delMini}>
                    <ThemedText style={styles.btnText}>Del</ThemedText>
                  </Pressable>
                </ThemedView>
              ))}
            </>
          ) : null}

          {tab === 'location' ? (
            <>
              <View style={styles.row}>
                <Pressable
                  disabled={busy}
                  onPress={() => void runCmd('locate', { mode: 'current' })}
                  style={[styles.primaryBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Track Current Location</ThemedText>
                </Pressable>
                <Pressable onPress={() => void loadDetail()} style={styles.ghostBtn}>
                  <ThemedText style={styles.btnText}>Refresh 5</ThemedText>
                </Pressable>
              </View>
              <Pressable
                disabled={busy}
                onPress={() => void runCmd('locate_on', { lock: true })}
                style={[styles.primaryBtn, { marginTop: Spacing.two }]}>
                <ThemedText style={styles.btnText}>Turn On Location</ThemedText>
              </Pressable>

              <ThemedText type="smallBold">Last 5 Final Locations on Internet ({locations.length})</ThemedText>
              {locations.length === 0 ? (
                <ThemedView type="backgroundElement" style={styles.card}>
                  <ThemedText type="small" themeColor="textSecondary">No location fixes recorded on server yet.</ThemedText>
                </ThemedView>
              ) : (
                locations.map((loc, idx) => (
                  <ThemedView key={loc.id} type="backgroundElement" style={styles.card}>
                    <View style={styles.rowBetween}>
                      <ThemedText type="smallBold">#{idx + 1} · {loc.source}</ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        {new Date(loc.recordedAt).toLocaleString()}
                      </ThemedText>
                    </View>
                    <ThemedText type="small">
                      {loc.latitude.toFixed(6)}, {loc.longitude.toFixed(6)} (±{Math.round(loc.accuracy ?? 0)}m)
                    </ThemedText>
                    <Pressable onPress={() => void Linking.openURL(loc.maps.open)} style={styles.primaryBtn}>
                      <ThemedText style={styles.btnText}>Open in Map</ThemedText>
                    </Pressable>
                  </ThemedView>
                ))
              )}
            </>
          ) : null}

          {tab === 'mirror' ? (
            <>
              <View style={styles.row}>
                <Pressable
                  disabled={busy}
                  onPress={() => void runCmd('screen_start', { width: 720, fps: 8, quality: 70, audio: screenAudio })}
                  style={[styles.primaryBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Start Mirror</ThemedText>
                </Pressable>
                <Pressable disabled={busy} onPress={() => void runCmd('screen_stop')} style={[styles.dangerBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Stop</ThemedText>
                </Pressable>
              </View>
              <View style={styles.rowBetween}>
                <ThemedText type="small">Capture Audio (Android 10+)</ThemedText>
                <Switch value={screenAudio} onValueChange={setScreenAudio} />
              </View>
              <Pressable onPress={() => {}} onLayout={onMirrorLayout} style={styles.mirrorBox}>
                {screenFrame ? (
                  <Pressable onPress={onMirrorTap} style={styles.mirrorTouch}>
                    <Image
                      source={{ uri: `data:image/jpeg;base64,${screenFrame.b64}` }}
                      style={styles.mirrorImg}
                      contentFit="contain"
                    />
                  </Pressable>
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    Tap Start Mirror to stream screen
                  </ThemedText>
                )}
              </Pressable>
              <View style={styles.row}>
                <Pressable onPress={() => void runCmd('key', { name: 'back' })} style={[styles.ghostBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Back</ThemedText>
                </Pressable>
                <Pressable onPress={() => void runCmd('key', { name: 'home' })} style={[styles.ghostBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Home</ThemedText>
                </Pressable>
                <Pressable onPress={() => void runCmd('key', { name: 'recents' })} style={[styles.ghostBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Recents</ThemedText>
                </Pressable>
              </View>
              <View style={styles.row}>
                <TextInput
                  style={[styles.input, styles.flex, { color: theme.text }]}
                  value={remoteText}
                  onChangeText={setRemoteText}
                  placeholder="Type text onto client phone…"
                  placeholderTextColor="#8e8e93"
                />
                <Pressable
                  onPress={() => void runCmd('text', { text: remoteText }).then(() => setRemoteText(''))}
                  style={styles.primaryBtn}>
                  <ThemedText style={styles.btnText}>Type</ThemedText>
                </Pressable>
              </View>
            </>
          ) : null}

          {tab === 'security' ? (
            <>
              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">Set Lock Screen Password Rules</ThemedText>
                <TextInput
                  style={[styles.input, { color: theme.text }]}
                  value={minLength}
                  onChangeText={setMinLength}
                  keyboardType="number-pad"
                  placeholder="Minimum length (e.g. 6)"
                  placeholderTextColor="#8e8e93"
                />
                <View style={styles.rowBetween}>
                  <ThemedText type="small">PIN-only (Numeric)</ThemedText>
                  <Switch value={pinOnly} onValueChange={setPinOnly} />
                </View>
                <Pressable
                  disabled={busy}
                  onPress={() =>
                    void runCmd('set_password_rules', {
                      minLength: Number(minLength) || 6,
                      pinOnly,
                      minNumeric: Number(minLength) || 4,
                      quality: pinOnly ? 'numeric' : 'alphanumeric',
                    })
                  }
                  style={styles.primaryBtn}>
                  <ThemedText style={styles.btnText}>Apply Password Rules</ThemedText>
                </Pressable>
              </ThemedView>

              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">Change Screen Lock PIN / Password</ThemedText>
                <TextInput
                  style={[styles.input, { color: theme.text }]}
                  value={newLockPin}
                  onChangeText={setNewLockPin}
                  placeholder="New screen lock PIN (min 4)"
                  placeholderTextColor="#8e8e93"
                  secureTextEntry
                />
                <Pressable
                  disabled={busy || newLockPin.length < 4}
                  onPress={() =>
                    void runCmd('set_lock_password', { password: newLockPin }).then(() => setNewLockPin(''))
                  }
                  style={styles.primaryBtn}>
                  <ThemedText style={styles.btnText}>Set Screen Lock</ThemedText>
                </Pressable>
              </ThemedView>

              <ThemedView type="backgroundElement" style={styles.card}>
                <ThemedText type="smallBold">Power & Emergency Wipe</ThemedText>
                <Pressable
                  disabled={busy}
                  onPress={() =>
                    Alert.alert('Shut Down Phone?', 'Attempt to power off this client phone remotely?', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Shut Down', style: 'destructive', onPress: () => void runCmd('shutdown') },
                    ])
                  }
                  style={styles.warnBtn}>
                  <ThemedText style={styles.btnText}>Shut Down Phone</ThemedText>
                </Pressable>
                <Pressable
                  disabled={busy}
                  onPress={() =>
                    Alert.alert('Restart Phone?', 'Attempt to reboot this client phone remotely?', [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Restart', style: 'destructive', onPress: () => void runCmd('reboot') },
                    ])
                  }
                  style={styles.warnBtn}>
                  <ThemedText style={styles.btnText}>Restart Phone</ThemedText>
                </Pressable>
                <Pressable onPress={() => setWipeModal(true)} style={styles.dangerBtn}>
                  <ThemedText style={styles.btnText}>Erase All Data (Factory Wipe)</ThemedText>
                </Pressable>
              </ThemedView>
            </>
          ) : null}
        </ScrollView>

        <Modal visible={Boolean(preview)} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <View style={styles.rowBetween}>
                <ThemedText type="smallBold">{preview?.title}</ThemedText>
                <Pressable onPress={() => setPreview(null)}>
                  <ThemedText style={styles.link}>Close</ThemedText>
                </Pressable>
              </View>
              {preview?.imageUri ? (
                <Image source={{ uri: preview.imageUri }} style={styles.previewImg} contentFit="contain" />
              ) : (
                <ScrollView style={styles.previewTextScroll}>
                  <ThemedText style={styles.previewText}>{preview?.text}</ThemedText>
                </ScrollView>
              )}
            </View>
          </View>
        </Modal>

        <Modal visible={wipeModal} transparent animationType="fade" onRequestClose={() => setWipeModal(false)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <ThemedText type="subtitle" style={styles.warnTitle}>
                Confirm Factory Wipe
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                This will erase all data on the client device. Enter your Administrator account password to confirm:
              </ThemedText>
              <TextInput
                style={[styles.input, { color: theme.text }]}
                value={wipePassword}
                onChangeText={setWipePassword}
                secureTextEntry
                placeholder="Admin password"
                placeholderTextColor="#8e8e93"
              />
              <View style={styles.row}>
                <Pressable onPress={() => setWipeModal(false)} style={[styles.ghostBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Cancel</ThemedText>
                </Pressable>
                <Pressable
                  onPress={() => {
                    const pw = wipePassword;
                    setWipeModal(false);
                    setWipePassword('');
                    void runCmd('wipe_data', { wipeExternal: false }, pw);
                  }}
                  style={[styles.dangerBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Erase Now</ThemedText>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
    gap: Spacing.two,
  },
  headerTitle: { flex: 1, textAlign: 'center' },
  link: { color: '#3c87f7', fontWeight: '700' },
  pill: { borderRadius: 100, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  tabBar: { maxHeight: 44 },
  tabBarContent: { paddingHorizontal: Spacing.four, gap: Spacing.two, alignItems: 'center' },
  tabBtn: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
    borderRadius: 100,
    backgroundColor: 'rgba(128,128,128,0.18)',
  },
  tabBtnActive: { backgroundColor: '#3c87f7' },
  tabText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  banner: {
    marginHorizontal: Spacing.four,
    marginTop: Spacing.one,
    padding: Spacing.two,
    borderRadius: Spacing.two,
    backgroundColor: 'rgba(60,135,247,0.16)',
  },
  bannerText: { fontSize: 12 },
  scroll: { padding: Spacing.four, gap: Spacing.three },
  card: { borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  input: {
    backgroundColor: 'rgba(128,128,128,0.14)',
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    fontSize: 15,
  },
  row: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex: { flex: 1 },
  primaryBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two + 4,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
  },
  ghostBtn: {
    backgroundColor: '#455060',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two + 4,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
  },
  warnBtn: {
    backgroundColor: '#e65100',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two + 4,
    alignItems: 'center',
  },
  dangerBtn: {
    backgroundColor: '#c62828',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two + 4,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
  },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  fsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Spacing.two,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  delMini: {
    backgroundColor: '#c62828',
    borderRadius: Spacing.one + 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  mirrorBox: {
    height: 360,
    backgroundColor: '#0c0f14',
    borderRadius: Spacing.three,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  mirrorTouch: { width: '100%', height: '100%' },
  mirrorImg: { width: '100%', height: '100%' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.78)',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  modalCard: {
    backgroundColor: '#151922',
    borderRadius: Spacing.three,
    padding: Spacing.four,
    gap: Spacing.three,
    maxHeight: '85%',
  },
  previewImg: { width: '100%', height: 320 },
  previewTextScroll: { maxHeight: 320 },
  previewText: { color: '#e6edf3', fontSize: 12 },
  warnTitle: { color: '#ff5252' },
});
