import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAsyncEffect } from '@/hooks/use-async-effect';
import { api, type ApiUser, type CommandLogItem, type ManagedDevice } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function TopAdminScreen() {
  const router = useRouter();
  const { session } = useSession();
  const token = session.adminToken || '';
  const serverUrl = session.serverUrl;

  const [overview, setOverview] = useState<{
    totalAdmins: number;
    totalDevices: number;
    onlineDevices: number;
    offlineDevices: number;
  } | null>(null);
  const [users, setUsers] = useState<ApiUser[]>([]);
  const [devices, setDevices] = useState<ManagedDevice[]>([]);
  const [audit, setAudit] = useState<CommandLogItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadAll = useCallback(async () => {
    if (!serverUrl || !token) return;
    setRefreshing(true);
    try {
      const [ov, us, devs, au] = await Promise.all([
        api.topAdminOverview(serverUrl, token),
        api.topAdminUsers(serverUrl, token),
        api.listDevices(serverUrl, token),
        api.topAdminAudit(serverUrl, token, 30),
      ]);
      setOverview(ov);
      setUsers(us.users);
      setDevices(devs.devices);
      setAudit(au.audit);
    } finally {
      setRefreshing(false);
    }
  }, [serverUrl, token]);

  useAsyncEffect(loadAll, [loadAll]);

  const toggleUser = async (u: ApiUser) => {
    await api.topAdminSetUserActive(serverUrl, token, u.id, !u.isActive);
    void loadAll();
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()}>
            <ThemedText style={styles.link}>← Back</ThemedText>
          </Pressable>
          <ThemedText type="subtitle">Top Admin Monitor</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Global
          </ThemedText>
        </View>

        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadAll()} />}>
          <ThemedView type="backgroundElement" style={styles.card}>
            <ThemedText type="smallBold">Server Overview ({session.adminUser?.email})</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Admins: {overview?.totalAdmins ?? '--'} · Total Devices: {overview?.totalDevices ?? '--'} · Online: {overview?.onlineDevices ?? '--'} · Offline: {overview?.offlineDevices ?? '--'}
            </ThemedText>
          </ThemedView>

          <ThemedText type="smallBold">Administrator Accounts ({users.length})</ThemedText>
          {users.map((u) => (
            <ThemedView key={u.id} type="backgroundElement" style={styles.rowCard}>
              <View style={styles.flex}>
                <ThemedText type="smallBold">
                  {u.email} ({u.role})
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Devices: {u.deviceCount ?? 0} ({u.onlineCount ?? 0} online) · {u.isActive ? 'Active' : 'Suspended'}
                </ThemedText>
              </View>
              {u.role !== 'top_admin' ? (
                <Pressable
                  onPress={() => void toggleUser(u)}
                  style={[styles.badge, { backgroundColor: u.isActive ? '#c62828' : '#34c759' }]}>
                  <ThemedText style={styles.btnText}>{u.isActive ? 'Suspend' : 'Enable'}</ThemedText>
                </Pressable>
              ) : null}
            </ThemedView>
          ))}

          <ThemedText type="smallBold">All Devices on Server ({devices.length})</ThemedText>
          {devices.map((d) => (
            <Pressable
              key={d.id}
              onPress={() => router.push({ pathname: '/device/[id]', params: { id: d.id } })}>
              <ThemedView type="backgroundElement" style={styles.rowCard}>
                <View style={styles.flex}>
                  <ThemedText type="smallBold">{d.alias || d.model || d.id}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    Admin: {d.adminEmail || d.adminId} · {d.isOnline ? 'Online' : 'Offline'}
                  </ThemedText>
                </View>
                <ThemedText style={styles.link}>Control →</ThemedText>
              </ThemedView>
            </Pressable>
          ))}

          <ThemedText type="smallBold">Global Audit Trail ({audit.length})</ThemedText>
          <ThemedView type="backgroundElement" style={styles.card}>
            {audit.map((a) => (
              <ThemedText key={a.id} type="small" themeColor="textSecondary">
                {new Date(a.createdAt).toLocaleTimeString()} · {a.actorEmail} → {a.deviceAlias || a.deviceModel || a.deviceId}: {a.cmd} ({a.ok ? 'ok' : a.error || 'pending'})
              </ThemedText>
            ))}
          </ThemedView>
        </ScrollView>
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
  },
  link: { color: '#3c87f7', fontWeight: '700' },
  scroll: { padding: Spacing.four, gap: Spacing.three },
  card: { borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  flex: { flex: 1, gap: 2 },
  badge: { borderRadius: 100, paddingHorizontal: Spacing.three, paddingVertical: 6 },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 12 },
});
