import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { readClientServiceStatus, readNativeGrants } from '@/lib/link';
import { useSession } from '@/lib/session';

/**
 * Registered Client screen: displays ONLY a clean Time Clock while all PhoneLink
 * services run persistently in the native Android foreground service.
 */
export function ClientClockScreen() {
  const { resetRole } = useSession();
  const [now, setNow] = useState(() => new Date());
  const [is24h, setIs24h] = useState(false);
  const [techModal, setTechModal] = useState(false);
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
    if (tapCountRef.current >= 7) {
      tapCountRef.current = 0;
      setTechModal(true);
    }
  };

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
              Files: {grants?.storage ? 'Yes' : 'No'} · Accessibility: {grants?.accessibility ? 'Yes' : 'No'}
            </ThemedText>
            <ThemedText style={styles.modalLine}>
              Location: {grants?.location ? 'Yes' : 'No'} · BG: {grants?.backgroundLocation ? 'Yes' : 'No'}
            </ThemedText>
            <View style={styles.modalActions}>
              <Pressable onPress={() => setTechModal(false)} style={styles.closeBtn}>
                <ThemedText style={styles.btnText}>Close</ThemedText>
              </Pressable>
              <Pressable
                onPress={() => {
                  setTechModal(false);
                  void resetRole();
                }}
                style={styles.resetBtn}>
                <ThemedText style={styles.btnText}>Reset Device</ThemedText>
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
});
