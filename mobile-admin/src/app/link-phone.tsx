import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useAsyncEffect } from '@/hooks/use-async-effect';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function LinkPhoneScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useSession();

  const [alias, setAlias] = useState('');
  /* DISABLED: Device Owner QR provisioning deferred to a future release.
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  */
  const [invite, setInvite] = useState<{
    inviteId: string;
    inviteToken: string;
    qr: string;
    expiresAt: number;
  } | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);
  /* DISABLED: Device Owner QR provisioning deferred to a future release.
  const [provisioning, setProvisioning] = useState<{
    qr: string;
    expiresAt: number;
    warning: string | null;
    versionName: string | null;
    versionCode: number | null;
    apkSize: number;
    publishedAt: number | null;
  } | null>(null);
  const [loadingProvisioning, setLoadingProvisioning] = useState(false);
  */
  const [manualToken, setManualToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const token = session.adminToken || '';
  const serverUrl = session.serverUrl;

  const generateQr = useCallback(async () => {
    if (!token || !serverUrl) return;
    setLoadingQr(true);
    setError(null);
    try {
      const res = await api.createAdminInvite(serverUrl, token, alias.trim() || undefined);
      setInvite({
        inviteId: res.inviteId,
        inviteToken: res.inviteToken,
        qr: res.qr,
        expiresAt: res.expiresAt,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate QR code');
    } finally {
      setLoadingQr(false);
    }
  }, [serverUrl, token, alias]);

  useAsyncEffect(generateQr, [token, serverUrl]);

  /* DISABLED: Device Owner QR provisioning deferred to a future release.
  const generateProvisioningQr = async () => {
    if (!token || !serverUrl) {
      setError('Admin session missing');
      return;
    }
    setLoadingProvisioning(true);
    setError(null);
    try {
      const res = await api.createProvisioningQr(serverUrl, token, {
        alias: alias.trim() || undefined,
        wifiSsid: wifiSsid.trim() || undefined,
        wifiPassword: wifiPassword || undefined,
      });
      setProvisioning({
        qr: res.qr,
        expiresAt: res.expiresAt,
        warning: res.warning,
        versionName: res.versionName,
        versionCode: res.versionCode,
        apkSize: res.apkSize,
        publishedAt: res.publishedAt,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate Device Owner QR');
    } finally {
      setLoadingProvisioning(false);
    }
  };
  */

  // Poll invite status so Admin auto-navigates as soon as the Client phone scans the QR
  useEffect(() => {
    if (!invite || !token || !serverUrl) return;
    const timer = setInterval(() => {
      void api
        .getAdminInviteStatus(serverUrl, token, invite.inviteId)
        .then((res) => {
          if (res.status === 'claimed' && res.deviceId) {
            clearInterval(timer);
            router.replace({ pathname: '/device/[id]', params: { id: res.deviceId } });
          } else if (res.status === 'expired') {
            setInvite(null);
          }
        })
        .catch(() => undefined);
    }, 2500);
    return () => clearInterval(timer);
  }, [invite, serverUrl, token, router]);

  const claimByToken = async () => {
    if (!token || !serverUrl) {
      setError('Admin session missing');
      return;
    }
    const clean = manualToken.trim();
    if (!clean) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.claimPairing(serverUrl, token, clean, alias.trim() || undefined);
      router.replace({ pathname: '/device/[id]', params: { id: res.device.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to link client phone');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.topRow}>
            <ThemedText type="subtitle">Link Client Phone</ThemedText>
            <Pressable onPress={() => router.back()}>
              <ThemedText type="small" style={styles.link}>
                Back
              </ThemedText>
            </Pressable>
          </View>

          <TextInput
            style={[styles.input, { color: theme.text }]}
            value={alias}
            onChangeText={setAlias}
            placeholder="Optional phone name (e.g. Delivery Phone 1)"
            placeholderTextColor="#8e8e93"
          />

          <ThemedView type="backgroundElement" style={styles.qrCard}>
            <ThemedText type="smallBold">Option 1: Client Scans This QR Code</ThemedText>
            <ThemedText type="small" themeColor="textSecondary" style={styles.centerText}>
              Open PhoneLink on the Client phone, grant permissions, and tap &quot;Scan Admin QR&quot;.
            </ThemedText>

            {invite?.qr ? (
              <Image source={{ uri: invite.qr }} style={styles.qrImage} contentFit="contain" />
            ) : (
              <View style={styles.qrPlaceholder}>
                {loadingQr ? (
                  <ActivityIndicator size="large" color="#3c87f7" />
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    QR expired or unavailable
                  </ThemedText>
                )}
              </View>
            )}

            <Pressable
              disabled={loadingQr}
              onPress={() => void generateQr()}
              style={styles.refreshBtn}>
              <ThemedText style={styles.btnText}>
                {loadingQr ? 'Generating…' : 'Refresh / Apply Name to QR'}
              </ThemedText>
            </Pressable>
          </ThemedView>

          {error ? <ThemedText style={styles.err}>{error}</ThemedText> : null}

          <ThemedView type="backgroundElement" style={styles.card}>
            <ThemedText type="smallBold">Option 2: Paste Token from Client Phone</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Copy the pairing token shown on the Client phone and paste it here to link.
            </ThemedText>
            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={manualToken}
              onChangeText={setManualToken}
              placeholder="Paste pairing token from Client"
              placeholderTextColor="#8e8e93"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Pressable
              disabled={busy || !manualToken.trim()}
              onPress={() => void claimByToken()}
              style={styles.primaryBtn}>
              <ThemedText style={styles.btnText}>
                {busy ? 'Linking…' : 'Link by Token'}
              </ThemedText>
            </Pressable>
          </ThemedView>

          {/* DISABLED: Device Owner QR provisioning deferred to a future release.
          <ThemedView type="backgroundElement" style={styles.qrCard}>
            <ThemedText type="smallBold">Option 3: Provision Device Owner (Factory Reset)</ThemedText>
            <ThemedText type="small" themeColor="textSecondary" style={styles.centerText}>
              Factory-reset the phone, then on the Android Setup Wizard welcome screen tap 6 times (or use
              zero-touch), connect to Wi-Fi, and scan this code. A normal scanner app cannot grant Device
              Owner — the phone must be unprovisioned.
            </ThemedText>

            {provisioning?.qr ? (
              <Image source={{ uri: provisioning.qr }} style={styles.qrImage} contentFit="contain" />
            ) : (
              <View style={styles.qrPlaceholder}>
                {loadingProvisioning ? (
                  <ActivityIndicator size="large" color="#3c87f7" />
                ) : (
                  <ThemedText type="small" themeColor="textSecondary">
                    Generate a QR to install PhoneLink as Device Owner
                  </ThemedText>
                )}
              </View>
            )}

            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={wifiSsid}
              onChangeText={setWifiSsid}
              placeholder="Wi-Fi SSID (optional, for auto-connect)"
              placeholderTextColor="#8e8e93"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TextInput
              style={[styles.input, { color: theme.text }]}
              value={wifiPassword}
              onChangeText={setWifiPassword}
              placeholder="Wi-Fi password (optional)"
              placeholderTextColor="#8e8e93"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Pressable
              disabled={loadingProvisioning}
              onPress={() => void generateProvisioningQr()}
              style={styles.primaryBtn}>
              <ThemedText style={styles.btnText}>
                {loadingProvisioning
                  ? 'Generating…'
                  : provisioning?.qr
                    ? 'Refresh Device Owner QR'
                    : 'Generate Device Owner QR'}
              </ThemedText>
            </Pressable>
            {provisioning ? (
              <ThemedText type="small" themeColor="textSecondary" style={styles.centerText}>
                Installs PhoneLink {provisioning.versionName ? `v${provisioning.versionName}` : ''}
                {provisioning.versionCode ? ` (build ${provisioning.versionCode})` : ''}
                {' · '}
                {(provisioning.apkSize / (1024 * 1024)).toFixed(0)} MB
                {provisioning.publishedAt
                  ? ` · published ${new Date(provisioning.publishedAt).toLocaleDateString()}`
                  : ''}
                {'\n'}Invite expires: {new Date(provisioning.expiresAt).toLocaleString()}
                {provisioning.warning ? `\nNote: ${provisioning.warning}` : ''}
              </ThemedText>
            ) : null}
          </ThemedView>
          */}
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
  input: {
    backgroundColor: 'rgba(128,128,128,0.14)',
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    fontSize: 15,
  },
  qrCard: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    alignItems: 'center',
    gap: Spacing.two,
  },
  centerText: { textAlign: 'center' },
  qrImage: {
    width: 240,
    height: 240,
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  qrPlaceholder: {
    width: 240,
    height: 240,
    borderRadius: 12,
    backgroundColor: 'rgba(128,128,128,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  refreshBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: 100,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
  },
  card: { borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  primaryBtn: {
    backgroundColor: '#3c87f7',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two + 4,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
  },
  btnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  err: { color: '#ff5252', fontSize: 13 },
});
