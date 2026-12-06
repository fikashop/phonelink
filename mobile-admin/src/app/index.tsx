import { ActivityIndicator, StyleSheet } from 'react-native';

import { AdminAuthScreen } from '@/components/AdminAuthScreen';
import { AdminFleetScreen } from '@/components/AdminFleetScreen';
import { ThemedView } from '@/components/themed-view';
import { useSession } from '@/lib/session';

export default function EntryGateScreen() {
  const { ready, session } = useSession();

  if (!ready) {
    return (
      <ThemedView style={styles.center}>
        <ActivityIndicator size="large" />
      </ThemedView>
    );
  }

  if (session.adminToken) {
    return <AdminFleetScreen />;
  }
  return <AdminAuthScreen />;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
