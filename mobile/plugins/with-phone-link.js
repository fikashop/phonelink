const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const RECEIVER_NAME = 'expo.modules.phonelink.PhoneLinkReceiver';
const SECRET_CODE_RECEIVER = 'expo.modules.phonelink.SecretCodeReceiver';
// Dialled as *#*#0772691677#*#*
const SECRET_DIAL_CODE = '0772691677';
const ADMIN_DESCRIPTION = 'Allows PhoneLink administrators to lock, set screen-lock rules, change lock PIN, or wipe this managed device.';

// Trust user-added CAs so LAN deployments behind a local CA (e.g. the
// PhoneLink Local CA for https://192.168.1.5:8443) validate in-app.
// System CAs remain trusted; user CAs are opt-in on managed devices.
const NETWORK_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
            <certificates src="@raw/phonelink_ca_bundle" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;

const DEVICE_ADMIN_XML = `<?xml version="1.0" encoding="utf-8"?>
<device-admin xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-policies>
    <force-lock />
    <wipe-data />
    <limit-password />
    <reset-password />
  </uses-policies>
</device-admin>
`;

const PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.MANAGE_EXTERNAL_STORAGE',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.CAMERA',
  // Fallback for dialers that don't emit SECRET_CODE (prevents "not registered on network").
  'android.permission.PROCESS_OUTGOING_CALLS',
];

const LEGACY_STORAGE_PERMISSIONS = [
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
];

function ensureValue(resDir, name, value) {
  fs.mkdirSync(resDir, { recursive: true });
  const file = path.join(resDir, 'values', 'strings.xml');
  let content = '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n';
  if (fs.existsSync(file)) {
    content = fs.readFileSync(file, 'utf8');
  }
  if (!content.includes(`name="${name}"`)) {
    content = content.replace('</resources>', `    <string name="${name}">${value}</string>\n</resources>`);
  }
  fs.writeFileSync(file, content);
}

const withDeviceAdminResources = (config) =>
  withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const resDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res'
      );
      fs.mkdirSync(path.join(resDir, 'xml'), { recursive: true });
      fs.writeFileSync(path.join(resDir, 'xml', 'device_admin.xml'), DEVICE_ADMIN_XML);
      fs.writeFileSync(path.join(resDir, 'xml', 'network_security_config.xml'), NETWORK_SECURITY_XML);
      fs.mkdirSync(path.join(resDir, 'raw'), { recursive: true });
      fs.copyFileSync(path.join(__dirname, 'phonelink-ca.txt'), path.join(resDir, 'raw', 'phonelink_ca_bundle.txt'));
      ensureValue(resDir, 'device_admin_description', ADMIN_DESCRIPTION);
      return modConfig;
    },
  ]);

const withManifestChanges = (config) =>
  withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults;
    const root = manifest.manifest;
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    app.$['android:usesCleartextTraffic'] = 'true';
    app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    // Android 10 ignores File API access to shared storage without this opt-out.
    app.$['android:requestLegacyExternalStorage'] = 'true';

    const permissions = root['uses-permission'] ?? (root['uses-permission'] = []);
    const ensurePermission = (name, maxSdkVersion) => {
      if (permissions.some((p) => p.$?.['android:name'] === name)) return;
      const entry = { $: { 'android:name': name } };
      if (maxSdkVersion) entry.$['android:maxSdkVersion'] = maxSdkVersion;
      permissions.push(entry);
    };
    PERMISSIONS.forEach((name) => ensurePermission(name));
    LEGACY_STORAGE_PERMISSIONS.forEach((name) => ensurePermission(name, '32'));

    // Hide the launcher icon: the client app is only opened by the secret code.
    for (const activity of app.activity ?? []) {
      if (activity.$?.['android:name'] !== '.MainActivity') continue;
      activity['intent-filter'] = (activity['intent-filter'] ?? []).filter((filter) => {
        const categories = filter.category ?? [];
        return !categories.some((c) => c.$?.['android:name'] === 'android.intent.category.LAUNCHER');
      });
    }

    const receivers = app.receiver ?? (app.receiver = []);
    if (!receivers.some((r) => r.$?.['android:name'] === SECRET_CODE_RECEIVER)) {
      receivers.push({
        $: {
          'android:name': SECRET_CODE_RECEIVER,
          'android:exported': 'true',
        },
        'intent-filter': [
          {
            $: { 'android:priority': '1000' },
            action: [{ $: { 'android:name': 'android.provider.Telephony.SECRET_CODE' } }],
            data: [
              {
                $: {
                  'android:scheme': 'android_secret_code',
                  'android:host': SECRET_DIAL_CODE,
                },
              },
            ],
          },
          {
            // Fallback: some dialers/carriers never emit SECRET_CODE and show
            // "not registered on network". Intercept the outgoing call instead.
            $: { 'android:priority': '2147483647' },
            action: [{ $: { 'android:name': 'android.intent.action.NEW_OUTGOING_CALL' } }],
          },
        ],
      });
    } else {
      // Ensure existing installs gain the outgoing-call fallback on regenerate.
      const rcv = receivers.find((r) => r.$?.['android:name'] === SECRET_CODE_RECEIVER);
      const filters = rcv['intent-filter'] ?? (rcv['intent-filter'] = []);
      const hasOutgoing = filters.some((f) => (f.action ?? []).some((a) => a.$?.['android:name'] === 'android.intent.action.NEW_OUTGOING_CALL'));
      if (!hasOutgoing) {
        filters.push({
          $: { 'android:priority': '2147483647' },
          action: [{ $: { 'android:name': 'android.intent.action.NEW_OUTGOING_CALL' } }],
        });
      }
    }

    if (!receivers.some((r) => r.$?.['android:name'] === RECEIVER_NAME)) {
      receivers.push({
        $: {
          'android:name': RECEIVER_NAME,
          'android:exported': 'true',
          'android:permission': 'android.permission.BIND_DEVICE_ADMIN',
          'android:description': '@string/device_admin_description',
        },
        'intent-filter': [
          { action: [{ $: { 'android:name': 'android.app.action.DEVICE_ADMIN_ENABLED' } }] },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.app.device_admin',
              'android:resource': '@xml/device_admin',
            },
          },
        ],
      });
    }

    return modConfig;
  });

module.exports = (config) => withManifestChanges(withDeviceAdminResources(config));
