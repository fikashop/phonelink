import { Image } from 'expo-image';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAsyncEffect } from '@/hooks/use-async-effect';
import { useTheme } from '@/hooks/use-theme';
import { api, type CommandLogItem, type LocationRecord, type ManagedDevice } from '@/lib/api';
import { useSession } from '@/lib/session';
import { httpToWsUrl } from '@/lib/storage';

type TabKey = 'overview' | 'files' | 'location' | 'mirror' | 'security';

type FsEntry = { name: string; path: string; size: number; modified: number; hidden: boolean };
type FsList = { path: string; dirs: FsEntry[]; files: FsEntry[] };

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);

// Glyphs are chosen from fonts shipped on Android (Roboto + Noto Sans Symbols),
// so they render on the admin phone where SF Symbols (expo-symbols) do not.
const NAV_ACTIONS = [
  { key: 'notifications', label: 'Notifications', glyph: '🔔' },
  { key: 'recents', label: 'Recent apps', glyph: '❐' },
  { key: 'home', label: 'Home', glyph: '⌂' },
  { key: 'back', label: 'Back', glyph: '←' },
] as const;

function extOf(name: string) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export default function DeviceControlScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const deviceId = String(id || '');
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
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
  const [mirrorFull, setMirrorFull] = useState(false);
  const [mirrorStreaming, setMirrorStreaming] = useState(false);
  const [frameBox, setFrameBox] = useState({ width: 0, height: 0 });
  const wsRef = useRef<WebSocket | null>(null);
  const autoOpenedRef = useRef(false);
  const streamingRef = useRef(false);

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

  useAsyncEffect(loadDetail, [loadDetail]);

  const runCmd = useCallback(
    async <T = unknown,>(cmd: string, args: Record<string, unknown> = {}, confirmPassword?: string): Promise<T | null> => {
      setBusy(true);
      setStatusMsg(null);
      try {
        const res = await api.sendCommand<T>(serverUrl, token, deviceId, cmd, args, confirmPassword);
        const warning =
          res && typeof res === 'object' && 'warning' in res
            ? String((res as { warning?: unknown }).warning || '')
            : '';
        setStatusMsg(warning ? `${cmd}: ${warning}` : `${cmd}: ok`);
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

  useAsyncEffect(
    async () => {
      if (tab === 'files' && !fsData && device?.isOnline) {
        await loadFiles('/storage/emulated/0');
      }
    },
    [tab, fsData, device?.isOnline, loadFiles],
  );

  // Live screen subscription while the device screen is open, so a mirror
  // session started elsewhere (web dashboard or another phone) shows up here.
  useEffect(() => {
    if (!serverUrl || !token || !deviceId) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }
    const ws = new WebSocket(httpToWsUrl(serverUrl, `/ws/admin?token=${encodeURIComponent(token)}`));
    wsRef.current = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'subscribe_screen', deviceId }));
      // Fetch latest cached frame if mirroring already started elsewhere
      ws.send(JSON.stringify({ t: 'screen_frame_get', deviceId, id: Date.now() }));
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.t === 'screen_frame' && msg.deviceId === deviceId && typeof msg.b64 === 'string') {
          setScreenFrame({ b64: msg.b64, width: msg.width || 360, height: msg.height || 640 });
        } else if (msg.t === 'screen_frame_get' && msg.ok && msg.frame) {
          // The server keeps the last frame after a stop; show it only while a
          // stream is actually live so a stopped mirror stays blank.
          if (streamingRef.current) {
            setScreenFrame({ b64: msg.frame.b64, width: msg.frame.width || 360, height: msg.frame.height || 640 });
          }
        } else if (msg.t === 'screen_state' && msg.deviceId === deviceId) {
          // Streaming may have been started here, on the web dashboard or on
          // another phone — pop the mirror up full screen once per session.
          const streaming = Boolean(msg.streaming);
          streamingRef.current = streaming;
          setMirrorStreaming(streaming);
          if (streaming) {
            if (!autoOpenedRef.current) {
              autoOpenedRef.current = true;
              setMirrorFull(true);
            }
          } else {
            autoOpenedRef.current = false;
            setMirrorFull(false);
            // Drop the last captured frame so the mirror section goes blank
            // instead of showing a stale screenshot of the stopped session.
            setScreenFrame(null);
          }
        }
      } catch {
        // ignore
      }
    };
    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [serverUrl, token, deviceId]);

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

  const selectTab = (next: TabKey) => {
    setTab(next);
    if (next !== 'mirror') {
      setMirrorFull(false);
      autoOpenedRef.current = false;
    }
  };

  // The frame is letterboxed inside the box ("contain"), so taps and swipes have
  // to be mapped to the displayed image area rather than the raw view bounds.
  const displayedFrameRect = (boxW: number, boxH: number) => {
    const fw = screenFrame?.width || 0;
    const fh = screenFrame?.height || 0;
    if (!boxW || !boxH || !fw || !fh) return null;
    const scale = Math.min(boxW / fw, boxH / fh);
    const w = fw * scale;
    const h = fh * scale;
    return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
  };

  const mirrorPoint = (locationX: number, locationY: number) => {
    const rect = displayedFrameRect(frameBox.width, frameBox.height);
    if (!rect) return null;
    // Ignore touches on the letterbox bars around the fitted frame.
    if (locationX < rect.x || locationX > rect.x + rect.w || locationY < rect.y || locationY > rect.y + rect.h) return null;
    return {
      x: Math.max(0, Math.min(1, (locationX - rect.x) / rect.w)),
      y: Math.max(0, Math.min(1, (locationY - rect.y) / rect.h)),
    };
  };

  const mirrorGestureRef = useRef<{ start: { x: number; y: number }; at: number; moved: boolean } | null>(null);

  // Drag on the mirror = swipe on the client phone (same `swipe` command the web
  // dashboard sends). A short press without movement stays a tap.
  const onMirrorTouchStart = (evt: GestureResponderEvent) => {
    const { locationX, locationY } = evt.nativeEvent;
    mirrorGestureRef.current = { start: { x: locationX, y: locationY }, at: Date.now(), moved: false };
  };

  const onMirrorTouchMove = (evt: GestureResponderEvent) => {
    const gesture = mirrorGestureRef.current;
    if (!gesture) return;
    const dx = evt.nativeEvent.locationX - gesture.start.x;
    const dy = evt.nativeEvent.locationY - gesture.start.y;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) gesture.moved = true;
  };

  const onMirrorTouchEnd = (evt: GestureResponderEvent) => {
    const gesture = mirrorGestureRef.current;
    mirrorGestureRef.current = null;
    if (!gesture) return;
    const { locationX, locationY } = evt.nativeEvent;
    const from = mirrorPoint(gesture.start.x, gesture.start.y);
    if (!from) return;
    if (!gesture.moved) {
      void runCmd('tap', { x: from.x, y: from.y, normalized: true });
      return;
    }
    const to = mirrorPoint(locationX, locationY);
    if (!to) return;
    const durationMs = Math.max(100, Math.min(1200, Date.now() - gesture.at));
    void runCmd('swipe', {
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
      normalized: true,
      durationMs,
    });
  };

  const onMirrorTouchCancel = () => {
    mirrorGestureRef.current = null;
  };

  const mirrorTouchProps = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: onMirrorTouchStart,
    onResponderMove: onMirrorTouchMove,
    onResponderRelease: onMirrorTouchEnd,
    onResponderTerminate: onMirrorTouchCancel,
    onResponderTerminationRequest: () => false,
  };

  const stopMirror = () => {
    autoOpenedRef.current = false;
    setMirrorStreaming(false);
    setMirrorFull(false);
    setScreenFrame(null);
    void runCmd('screen_stop');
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
            <Pressable key={k} onPress={() => selectTab(k)} style={[styles.tabBtn, tab === k && styles.tabBtnActive]}>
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
                <Pressable disabled={busy} onPress={stopMirror} style={[styles.dangerBtn, styles.flex]}>
                  <ThemedText style={styles.btnText}>Stop</ThemedText>
                </Pressable>
              </View>
              <View style={styles.rowBetween}>
                <ThemedText type="small">Capture Audio (Android 10+)</ThemedText>
                <Switch value={screenAudio} onValueChange={setScreenAudio} />
              </View>
              <Pressable onPress={() => setMirrorFull(true)} style={styles.mirrorBox}>
                {screenFrame ? (
                  <>
                    <Image
                      source={{ uri: `data:image/jpeg;base64,${screenFrame.b64}` }}
                      style={styles.mirrorImg}
                      contentFit="contain"
                    />
                    <View style={styles.mirrorOpenBadge}>
                      <Text style={styles.mirrorOpenText}>⤢ Full Screen</Text>
                    </View>
                  </>
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    Tap Start Mirror to stream screen
                  </ThemedText>
                )}
              </Pressable>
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
                <Pressable
                  disabled={busy || !device?.grants.deviceOwner}
                  onPress={() =>
                    Alert.alert(
                      'Lock & Freeze Password?',
                      'This locks the phone and makes the screen lock password managed, so the client cannot change it. Requires Device Owner.',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Lock & Freeze',
                          style: 'destructive',
                          onPress: () =>
                            void runCmd<{ passwordUpdated?: boolean; warning?: string | null }>('lock_password_changes', {
                              minLength: Number(minLength) || 6,
                              pinOnly,
                              minNumeric: Number(minLength) || 4,
                              password: newLockPin,
                            }).then((res) => {
                              if (res && !res.warning) setNewLockPin('');
                            }),
                        },
                      ],
                    )
                  }
                  style={[styles.warnBtn, !device?.grants.deviceOwner && { opacity: 0.5 }]}>
                  <ThemedText style={styles.btnText}>Lock & Freeze Password</ThemedText>
                </Pressable>
                <Pressable
                  disabled={busy || !device?.grants.deviceOwner || !device?.policy?.passwordLocked}
                  onPress={() =>
                    Alert.alert(
                      'Unlock Password?',
                      'Allow the client to change the screen lock password again?',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Unlock',
                          onPress: () => void runCmd('unlock_password_changes'),
                        },
                      ],
                    )
                  }
                  style={[
                    styles.primaryBtn,
                    (!device?.grants.deviceOwner || !device?.policy?.passwordLocked) && { opacity: 0.5 },
                  ]}>
                  <ThemedText style={styles.btnText}>Unlock Password</ThemedText>
                </Pressable>
                <ThemedText type="small" themeColor="textSecondary">
                  {device?.policy?.passwordLocked
                    ? 'Password changes are locked on this device. Use Unlock Password to release the freeze.'
                    : 'Requires Device Owner. Optionally enter a new PIN above before locking.'}
                </ThemedText>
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

        <Modal
          visible={mirrorFull}
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => setMirrorFull(false)}>
          <View style={styles.fullscreen}>
            <StatusBar hidden />
            <View
              style={styles.fullscreenStage}
              onLayout={(e: LayoutChangeEvent) => {
                const { width, height } = e.nativeEvent.layout;
                setFrameBox((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
              }}>
              {screenFrame ? (
                <View style={StyleSheet.absoluteFill} {...mirrorTouchProps}>
                  <Image
                    source={{ uri: `data:image/jpeg;base64,${screenFrame.b64}` }}
                    style={styles.fullscreenImg}
                    contentFit="contain"
                  />
                </View>
              ) : (
                <Text style={styles.fullscreenHint}>Waiting for screen…</Text>
              )}
            </View>
            {mirrorStreaming ? (
              <View style={[styles.livePill, { top: insets.top + 18, left: insets.left + 16 }]}>
                <View style={styles.liveDot} />
                <Text style={styles.liveText}>LIVE</Text>
              </View>
            ) : null}
            <Pressable
              onPress={() => setMirrorFull(false)}
              accessibilityRole="button"
              accessibilityLabel="Exit mirror"
              hitSlop={16}
              style={[styles.exitBtn, { top: insets.top + 12, right: insets.right + 12 }]}>
              <Text style={styles.exitX}>✕</Text>
            </Pressable>
            <View style={[styles.navRail, { top: insets.top + 68, right: insets.right + 12 }]}>
              {NAV_ACTIONS.map((action) => (
                <Pressable
                  key={action.key}
                  onPress={() => void runCmd('key', { key: action.key })}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  hitSlop={8}
                  style={styles.navBtn}>
                  <Text style={styles.navGlyph}>{action.glyph}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </Modal>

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
    height: 320,
    backgroundColor: '#0c0f14',
    borderRadius: Spacing.three,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mirrorImg: { width: '100%', height: '100%' },
  mirrorOpenBadge: {
    position: 'absolute',
    bottom: Spacing.two,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 100,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
  },
  mirrorOpenText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  fullscreen: { flex: 1, backgroundColor: '#000000' },
  fullscreenStage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fullscreenImg: { width: '100%', height: '100%' },
  fullscreenHint: { color: '#8e8e93', fontSize: 14 },
  exitBtn: {
    position: 'absolute',
    zIndex: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  exitX: { color: '#ffffff', fontSize: 20, fontWeight: '700', lineHeight: 24 },
  navRail: { position: 'absolute', zIndex: 20, gap: 10 },
  navBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  navGlyph: { color: '#ffffff', fontSize: 20, lineHeight: 24, fontWeight: '600' },
  livePill: {
    position: 'absolute',
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 100,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#ff3b30' },
  liveText: { color: '#ffffff', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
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
