'use strict';

/**
 * Publishes the current client release APK so provisioning QRs install it.
 *
 *   npm run publish-apk                 # uses the default release build output
 *   npm run publish-apk -- ./some.apk   # explicit file
 *
 * The APK is copied under a versioned, immutable name into PHONELINK_APK_DIR
 * (default: backend/data/apk) and `latest.json` is updated atomically. Every
 * Device Owner QR generated after this points at that exact file and checksum.
 */

const fs = require('fs');
const path = require('path');
const env = require('../src/config/env');
const { publishApk } = require('../src/services/apkService');

const DEFAULT_SOURCE = path.resolve(
  __dirname,
  '..',
  '..',
  'mobile',
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'release',
  'app-release.apk'
);

function parseArgs(argv) {
  const args = { sourcePath: null, keep: null };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--keep') {
      args.keep = Number(argv[i + 1]) || null;
      i += 1;
    } else if (!value.startsWith('--')) {
      args.sourcePath = value;
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const sourcePath = args.sourcePath || env.APK_PATH || DEFAULT_SOURCE;
  if (!fs.existsSync(sourcePath)) {
    console.error(`APK not found: ${sourcePath}`);
    console.error('Build it first: cd mobile/android && ./gradlew assembleRelease');
    process.exit(1);
  }

  const meta = publishApk({ sourcePath, keep: args.keep ?? env.APK_KEEP });
  const sizeMb = (meta.size / (1024 * 1024)).toFixed(1);
  console.log('Published client APK');
  console.log(`  file:      ${meta.fileName}`);
  console.log(`  version:   ${meta.versionName || 'unknown'} (code ${meta.versionCode || '?'})`);
  console.log(`  size:      ${sizeMb} MB`);
  console.log(`  sha256:    ${meta.checksum}`);
  console.log(`  signature: ${meta.signatureChecksum || 'unavailable (set PHONELINK_APK_SIGNATURE_CHECKSUM)'}`);
  console.log(`  stored in: ${env.APK_DIR}`);
  console.log(`  download:  /download/${encodeURIComponent(meta.fileName)}`);
}

main();
