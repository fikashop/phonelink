'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const env = require('../config/env');

let dbInstance = null;

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('top_admin', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alias TEXT,
  name TEXT,
  model TEXT,
  brand TEXT,
  os TEXT,
  os_version TEXT,
  sdk INTEGER,
  token_hash TEXT NOT NULL UNIQUE,
  grants_json TEXT NOT NULL DEFAULT '{}',
  battery_json TEXT,
  network_json TEXT,
  system_json TEXT,
  ip TEXT,
  is_online INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER,
  paired_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_devices_admin ON devices(admin_id);

CREATE TABLE IF NOT EXISTS pairing_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL,
  device_meta_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK(status IN ('pending', 'claimed', 'expired')),
  claimed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  issued_device_token TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pairing_status ON pairing_sessions(status, expires_at);

CREATE TABLE IF NOT EXISTS admin_invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alias TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending', 'claimed', 'expired')),
  claimed_device_id TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_invites_status ON admin_invites(status, expires_at);

CREATE TABLE IF NOT EXISTS device_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  accuracy REAL,
  altitude REAL,
  speed REAL,
  heading REAL,
  source TEXT,
  maps_open TEXT,
  maps_embed TEXT,
  recorded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_locations_device_time
  ON device_locations(device_id, recorded_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS device_policies (
  device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  min_length INTEGER,
  pin_only INTEGER NOT NULL DEFAULT 0,
  quality TEXT,
  password_locked INTEGER NOT NULL DEFAULT 0,
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS command_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_email TEXT,
  actor_role TEXT,
  actor_type TEXT NOT NULL DEFAULT 'jwt',
  api_key_id TEXT,
  cmd TEXT NOT NULL,
  args_json TEXT,
  ok INTEGER,
  result_summary TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_cmd_logs_device_time
  ON command_logs(device_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL UNIQUE,
  key_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL DEFAULT '["devices:read"]',
  expires_at INTEGER,
  last_used_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON api_keys(prefix);

CREATE TABLE IF NOT EXISTS contact_messages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT,
  message TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'enterprise-site',
  ip TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contact_created ON contact_messages(created_at DESC);
`;

function getDb() {
  if (dbInstance) return dbInstance;
  if (env.DB_PATH !== ':memory:') {
    env.ensureDir(path.dirname(env.DB_PATH));
  }
  const db = new DatabaseSync(env.DB_PATH);
  db.exec(SCHEMA_SQL);
  const policyColumns = db.prepare('PRAGMA table_info(device_policies)').all();
  if (!policyColumns.some((column) => column.name === 'password_locked')) {
    db.exec('ALTER TABLE device_policies ADD COLUMN password_locked INTEGER NOT NULL DEFAULT 0');
  }
  const commandLogColumns = db.prepare('PRAGMA table_info(command_logs)').all();
  if (!commandLogColumns.some((column) => column.name === 'actor_type')) {
    db.exec(`ALTER TABLE command_logs ADD COLUMN actor_type TEXT NOT NULL DEFAULT 'jwt'`);
  }
  if (!commandLogColumns.some((column) => column.name === 'api_key_id')) {
    db.exec('ALTER TABLE command_logs ADD COLUMN api_key_id TEXT');
  }
  // Reset transient online flags on startup; live sockets mark devices online as they connect.
  db.exec('UPDATE devices SET is_online = 0');
  dbInstance = db;
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
  }
}

module.exports = { getDb, closeDb };
