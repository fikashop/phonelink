'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');

// Deployment config lives in the project-root .env (see /.env.example).
// Real environment variables always win; loadEnvFile never overrides them.
for (const candidate of [path.join(ROOT_DIR, '..', '.env'), path.join(ROOT_DIR, '.env')]) {
  try {
    process.loadEnvFile(candidate);
  } catch {
    // missing optional env file — fall through to process env / defaults
  }
}

const DB_PATH = process.env.PHONELINK_DB_PATH
  ? path.resolve(process.env.PHONELINK_DB_PATH)
  : path.join(DEFAULT_DATA_DIR, 'phonelink.db');

// When set (e.g. postgresql:///phonelink?host=/var/run/postgresql), the relay
// uses PostgreSQL instead of the SQLite file at DB_PATH. Unset = SQLite (dev/tests).
const DATABASE_URL = (process.env.PHONELINK_DATABASE_URL || '').trim();

// Optional Redis cache (e.g. redis://127.0.0.1:6379/15). When set, hot reads
// (auth user rows, latest device locations) and rate-limit counters go
// through Redis; when unset the relay behaves exactly as before.
const REDIS_URL = (process.env.PHONELINK_REDIS_URL || '').trim();

const DATA_DIR = DB_PATH === ':memory:' ? DEFAULT_DATA_DIR : path.dirname(DB_PATH);

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  }
}

function loadOrCreateSecret() {
  if (process.env.PHONELINK_JWT_SECRET) {
    return process.env.PHONELINK_JWT_SECRET;
  }
  ensureDir(DATA_DIR);
  const secretFile = path.join(DATA_DIR, '.jwt_secret');
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(secretFile, generated + '\n', { mode: 0o600 });
  return generated;
}

module.exports = {
  PORT: Number(process.argv[2]) || Number(process.env.PHONELINK_PORT) || 7842,
  HOST: (process.env.PHONELINK_BIND || '').trim() || '0.0.0.0',
  WEB_DIR: path.resolve(process.env.PHONELINK_WEB_DIR || path.join(ROOT_DIR, '..', 'web')),
  SERVE_WEB: process.env.PHONELINK_SERVE_WEB !== '0',
  // When set (e.g. http://127.0.0.1:4173), non-API page requests are proxied
  // to the Next.js web console instead of serving the legacy static web/.
  WEB_PROXY: (process.env.PHONELINK_WEB_PROXY || '').trim().replace(/\/+$/, ''),
  DASHBOARD_URL: (process.env.PHONELINK_DASHBOARD_URL || '').trim().replace(/\/+$/, ''),
  QR_HOST: (process.env.PHONELINK_QR_HOST || '').trim(),
  QR_PORT: Number(process.env.PHONELINK_QR_PORT) || Number(process.argv[2]) || Number(process.env.PHONELINK_PORT) || 7842,
  DB_PATH,
  DATABASE_URL,
  REDIS_URL,
  DATA_DIR,
  JWT_SECRET: loadOrCreateSecret(),
  JWT_TTL_SECONDS: Number(process.env.PHONELINK_JWT_TTL) || 60 * 60 * 24 * 30,
  PAIRING_TTL_MS: Number(process.env.PHONELINK_PAIRING_TTL_MS) || 10 * 60 * 1000,
  PROVISIONING_INVITE_TTL_MS: Number(process.env.PHONELINK_PROVISIONING_INVITE_TTL_MS) || 24 * 60 * 60 * 1000,
  PROVISIONING_COMPONENT: (process.env.PHONELINK_PROVISIONING_COMPONENT || 'com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver').trim(),
  PROVISIONING_PACKAGE: (process.env.PHONELINK_PROVISIONING_PACKAGE || 'com.phonelink.app').trim(),
  APK_PATH: path.resolve(process.env.PHONELINK_APK_PATH || path.join(ROOT_DIR, '..', 'mobile', 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')),
  APK_DIR: path.resolve(process.env.PHONELINK_APK_DIR || path.join(DATA_DIR, 'apk')),
  APK_KEEP: Number(process.env.PHONELINK_APK_KEEP) || 3,
  MAX_APK_BYTES: Number(process.env.PHONELINK_MAX_APK_BYTES) || 512 * 1024 * 1024,
  APK_DIR_MAX_BYTES: Number(process.env.PHONELINK_APK_DIR_MAX_BYTES) || 0,
  APK_URL: (process.env.PHONELINK_APK_URL || '').trim(),
  APK_SIGNATURE_CHECKSUM: (process.env.PHONELINK_APK_SIGNATURE_CHECKSUM || '').trim(),
  APKSIGNER_PATH: (process.env.PHONELINK_APKSIGNER_PATH || '').trim(),
  TOP_ADMIN_EMAIL: 'stevengiki201@gmail.com',
  TOP_ADMIN_NAME: process.env.PHONELINK_TOP_ADMIN_NAME || 'Top Admin',
  TOP_ADMIN_PASSWORD: process.env.PHONELINK_TOP_ADMIN_PASSWORD || '',
  ALLOW_OPEN_REGISTER: process.env.PHONELINK_ALLOW_REGISTER !== '0',
  MIN_PASSWORD_LENGTH: Math.min(64, Math.max(4, Number(process.env.PHONELINK_MIN_PASSWORD_LENGTH) || 6)),
  MAX_LOCATIONS_RETAINED: Number(process.env.PHONELINK_MAX_LOCATIONS) || 100,
  CORS_ORIGIN: (process.env.PHONELINK_CORS_ORIGIN || '*').trim(),
  RATE_LIMIT_LOGIN: Number(process.env.PHONELINK_RATE_LIMIT_LOGIN) || 20,
  RATE_LIMIT_PAIRING: Number(process.env.PHONELINK_RATE_LIMIT_PAIRING) || 30,
  RATE_LIMIT_COMMAND: Number(process.env.PHONELINK_RATE_LIMIT_COMMAND) || 120,
  RATE_LIMIT_CONTACT: Number(process.env.PHONELINK_RATE_LIMIT_CONTACT) || 10,
  ensureDir,
};
