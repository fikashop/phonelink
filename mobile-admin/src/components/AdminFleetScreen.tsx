import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAsyncEffect } from '@/hooks/use-async-effect';
import { api, type ManagedDevice } from '@/lib/api';
import { useSession } from '@/lib/session';
import { httpToWsUrl } from '@/lib/storage';

export function AdminFleetScreen() {
  const router = useRouter();
  const { session, signOutAdmin } = useSession();
  const [devices, setDevices] = useState<ManagedDevice[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const token = session.adminToken || '';
  const isTopAdmin = session.adminUser?.role === 'top_admin';

  const loadDevices = useCallback(async () => {
    if (!session.serverUrl || !token) return;
    setRefreshing(true);
    setError(null);
    try {
      const res = await api.listDevices(session.serverUrl, token);
      setDevices(res.devices);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load devices');
    } finally {
      setRefreshing(false);
    }
  }, [session.serverUrl, token]);

  useAsyncEffect(loadDevices, [loadDevices]);

  // Live status updates via /ws/admin
  useEffect(() => {
    if (!session.serverUrl || !token) return;
    const wsUrl = httpToWsUrl(session.serverUrl, `/ws/admin?token=${encodeURIComponent(token)}`);
    const ws = new WebSocket(wsUrl);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.t === 'devices_snapshot' && Array.isArray(msg.devices)) {
          setDevices(msg.devices);
        } else if (msg.t === 'device_paired' && msg.device) {
          setDevices((prev) => [msg.device, ...prev.filter((d) => d.id !== msg.device.id)]);
        } else if (msg.t === 'device_state' && msg.device) {
          setDevices((prev) =>
            prev.map((d) => (d.id === msg.deviceId ? { ...d, ...msg.device, isOnline: Boolean(msg.online) } : d)),
          );
        } else if (msg.t === 'device_status' && msg.deviceId) {
          setDevices((prev) =>
            prev.map((d) =>
              d.id === msg.deviceId
                ? { ...d, battery: msg.battery ?? d.battery, grants: msg.grants ?? d.grants }
                : d,
            ),
          );
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [session.serverUrl, token]);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadDevices()} />}>
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <ThemedText type="subtitle">
                {isTopAdmin ? 'Top Admin Console' : 'Admin Console'}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {session.adminUser?.email}
              </ThemedText>
            </View>
            <Pressable onPress={() => void signOutAdmin()} style={styles.ghostBtn}>
              <ThemedText type="smallBold">Sign Out</ThemedText>
            </Pressable>
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              onPress={() => router.push('/link-phone')}
              style={[styles.primaryBtn, styles.flexBtn]}>
              <ThemedText style={styles.btnText}>+ Link Phone</ThemedText>
            </Pressable>
            {isTopAdmin ? (
              <Pressable
                onPress={() => router.push('/top-admin')}
                style={[styles.topBtn, styles.flexBtn]}>
                <ThemedText style={styles.btnText}>Global Monitor</ThemedText>
              </Pressable>
            ) : null}
          </View>

          {error ? <ThemedText style={styles.err}>{error}</ThemedText> : null}

          <ThemedText type="smallBold">
            {isTopAdmin ? `All Server Phones (${devices.length})` : `Managed Phones (${devices.length})`}
          </ThemedText>

          {devices.length === 0 ? (
            <ThemedView type="backgroundElement" style={styles.emptyCard}>
              <ThemedText type="small" themeColor="textSecondary">
                No phones linked yet. Tap &quot;+ Link Phone&quot; to generate a QR code for the Client phone to scan, or paste the Client&apos;s pairing token.
              </ThemedText>
            </ThemedView>
          ) : (
            devices.map((d) => (
              <Pressable
                key={d.id}
                onPress={() => router.push({ pathname: '/device/[id]', params: { id: d.id } })}>
                <ThemedView type="backgroundElement" style={styles.deviceCard}>
                  <View style={styles.deviceTop}>
                    <ThemedText type="smallBold">
                      {d.alias || d.model || d.name || 'Client Phone'}
                    </ThemedText>
                    <View
                      style={[
                        styles.pill,
                        { backgroundColor: d.isOnline ? '#34c759' : '#6c757d' },
                      ]}>
                      <ThemedText style={styles.pillText}>
                        {d.isOnline ? 'Online' : 'Offline'}
                      </ThemedText>
                    </View>
                  </View>
                  <ThemedText type="small" themeColor="textSecondary">
                    {[d.brand, d.model, d.osVersion ? `Android ${d.osVersion}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </ThemedText>
                  <View style={styles.metaRow}>
                    <ThemedText type="small" themeColor="textSecondary">
                      Battery: {d.battery?.level != null && d.battery.level >= 0 ? `${d.battery.level}%` : '--'}
                    </ThemedText>
                    {isTopAdmin && d.adminEmail ? (
                      <ThemedText type="small" themeColor="textSecondary">
                        Owner: {d.adminEmail}
                      </ThemedText>
                    ) : null}
                  </View>
                </ThemedView>
              </Pressable>
            ))
          )}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safe: { flex: 1 },
  scroll: { padding: Spacing.four, gap: Spacing.three },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headerLeft: { flex: 1, gap: 2 },
  ghostBtn: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
    borderRadius: 100,
    backgroundColor: 'rgba(128,128,128,0.18)',
  },
  actionsRow: { flexDirection: 'row', gap: Spacing.two },
  flexBtn: { flex: 1 },
  primaryBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.three,
    alignItems: 'center',
  },
  topBtn: {
    backgroundColor: '#7b2cbf',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.three,
    alignItems: 'center',
  },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  emptyCard: { borderRadius: Spacing.three, padding: Spacing.four },
  deviceCard: { borderRadius: Spacing.three, padding: Spacing.three, gap: 6 },
  deviceTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pill: { borderRadius: 100, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  err: { color: '#ff5252', fontSize: 13 },
});
