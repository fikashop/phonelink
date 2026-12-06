import { useCallback, useState } from 'react';
import { FlatList, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAsyncEffect } from '@/hooks/use-async-effect';
import { api, type CommandLogItem } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function LogScreen() {
  const { session } = useSession();
  const [entries, setEntries] = useState<CommandLogItem[]>([]);

  const load = useCallback(async () => {
    if (!session.serverUrl || !session.adminToken || session.adminUser?.role !== 'top_admin') return;
    try {
      const res = await api.topAdminAudit(session.serverUrl, session.adminToken, 50);
      setEntries(res.audit);
    } catch {
      // ignore
    }
  }, [session.serverUrl, session.adminToken, session.adminUser?.role]);

  useAsyncEffect(load, [load]);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <ThemedText type="subtitle" style={styles.title}>
          Activity
        </ThemedText>
        <FlatList
          data={entries}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
              No activity logs available.
            </ThemedText>
          }
          renderItem={({ item }) => (
            <ThemedView style={styles.row}>
              <ThemedText type="code" themeColor="textSecondary" style={styles.time}>
                {new Date(item.createdAt).toLocaleTimeString()}
              </ThemedText>
              <ThemedText type="code" style={styles.text} numberOfLines={2}>
                {item.cmd} · {item.ok ? 'ok' : item.error || 'pending'}
              </ThemedText>
            </ThemedView>
          )}
        />
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1 },
  title: { paddingHorizontal: Spacing.four, paddingTop: Spacing.two, paddingBottom: Spacing.two },
  listContent: { paddingHorizontal: Spacing.four, paddingBottom: Spacing.five, gap: Spacing.one },
  empty: { paddingVertical: Spacing.six, textAlign: 'center' },
  row: { flexDirection: 'row', gap: Spacing.two, alignItems: 'flex-start', paddingVertical: Spacing.one },
  time: { width: 70 },
  text: { flex: 1 },
});
