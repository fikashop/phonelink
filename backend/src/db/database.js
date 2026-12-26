'use strict';

// Dual-mode database layer.
//  - SQLite (default, local dev + smoke tests): node:sqlite DatabaseSync.
//  - PostgreSQL (production): set PHONELINK_DATABASE_URL; queries run through
//    a `pg` pool. All repository functions are async in both modes; the
//    prepare().get/all/run shim preserves the familiar call shape while
//    allowing `await` in both dialects.
// SQL dialect differences are translated in translateForPostgres():
//   ? placeholders        -> $1..$n
//   INSERT OR IGNORE      -> INSERT ... ON CONFLICT DO NOTHING
//   GROUP_CONCAT(x)       -> STRING_AGG(x::text, ',')
//   rowid                 -> id
// Epoch-ms columns are BIGINT in PostgreSQL (JS Date.now() exceeds int4).

const path = require('path');
const env = require('../config/env');
const cache = require('../cache/cache');

function isPostgres() {
  return Boolean(env.DATABASE_URL);
}

// ---------------------------------------------------------------------------
// SQLite schema + migrations (unchanged from the pre-PostgreSQL era)
// ---------------------------------------------------------------------------
const SQLITE_SCHEMA_SQL = `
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
  last_login_at INTEGER,
  tokens_valid_after INTEGER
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

CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY,
  package_name TEXT NOT NULL,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'owner',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_user_id, package_name)
);

CREATE TABLE IF NOT EXISTS app_shares (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (app_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_app_shares_user ON app_shares(user_id);

CREATE TABLE IF NOT EXISTS app_versions (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  version_code INTEGER NOT NULL,
  version_name TEXT NOT NULL DEFAULT '',
  min_sdk INTEGER,
  file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  signer_sha256 TEXT,
  size_bytes INTEGER NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(app_id, version_code)
);

CREATE INDEX IF NOT EXISTS idx_app_versions_app ON app_versions(app_id, version_code DESC);
CREATE INDEX IF NOT EXISTS idx_app_versions_sha ON app_versions(sha256);

CREATE TABLE IF NOT EXISTS device_app_inventory (
  device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  apps_json TEXT NOT NULL,
  reported_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  app_id TEXT REFERENCES apps(id) ON DELETE SET NULL,
  app_version_id TEXT REFERENCES app_versions(id) ON DELETE SET NULL,
  package_name TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  scheduled_at INTEGER,
  base_url TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS deployment_targets (
  id TEXT PRIMARY KEY,
  deployment_id TEXT NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  progress INTEGER,
  message TEXT NOT NULL DEFAULT '',
  error TEXT,
  command_id INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  finished_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_deployments_creator ON deployments(created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deployment_targets_deployment ON deployment_targets(deployment_id);
CREATE INDEX IF NOT EXISTS idx_deployment_targets_command ON deployment_targets(device_id, command_id);
`;

function initSqlite() {
  if (sqlite) return sqlite;
  const { DatabaseSync } = require('node:sqlite');
  if (env.DB_PATH !== ':memory:') {
    env.ensureDir(path.dirname(env.DB_PATH));
  }
  const db = new DatabaseSync(env.DB_PATH);
  db.exec(SQLITE_SCHEMA_SQL);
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
  const deploymentColumns = db.prepare('PRAGMA table_info(deployments)').all();
  if (!deploymentColumns.some((column) => column.name === 'scheduled_at')) {
    db.exec('ALTER TABLE deployments ADD COLUMN scheduled_at INTEGER');
  }
  if (!deploymentColumns.some((column) => column.name === 'base_url')) {
    db.exec('ALTER TABLE deployments ADD COLUMN base_url TEXT');
  }
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some((column) => column.name === 'tokens_valid_after')) {
    db.exec('ALTER TABLE users ADD COLUMN tokens_valid_after INTEGER');
  }
  // App Repository ownership: rebuild apps with owner_user_id + per-owner
  // package uniqueness. Existing rows are owned by their creator (Top Admin
  // seeded the pre-ownership library).
  const appColumns = db.prepare('PRAGMA table_info(apps)').all();
  if (appColumns.length && !appColumns.some((column) => column.name === 'owner_user_id')) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
      CREATE TABLE apps_new (
        id TEXT PRIMARY KEY,
        package_name TEXT NOT NULL,
        name TEXT NOT NULL,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        visibility TEXT NOT NULL DEFAULT 'owner',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(owner_user_id, package_name)
      );
      INSERT INTO apps_new (id, package_name, name, owner_user_id, created_by, created_at, updated_at)
      SELECT id, package_name, name,
             COALESCE(created_by,
                      (SELECT id FROM users WHERE role = 'top_admin' ORDER BY created_at ASC LIMIT 1),
                      (SELECT id FROM users ORDER BY created_at ASC LIMIT 1)),
             created_by, created_at, updated_at
      FROM apps
      WHERE COALESCE(created_by,
                     (SELECT id FROM users WHERE role = 'top_admin' ORDER BY created_at ASC LIMIT 1),
                     (SELECT id FROM users ORDER BY created_at ASC LIMIT 1)) IS NOT NULL;
      DROP TABLE apps;
      ALTER TABLE apps_new RENAME TO apps;
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }
  db.exec('PRAGMA foreign_keys = ON');
  const rebuiltAppColumns = db.prepare('PRAGMA table_info(apps)').all();
  if (rebuiltAppColumns.length && !rebuiltAppColumns.some((column) => column.name === 'visibility')) {
    db.exec("ALTER TABLE apps ADD COLUMN visibility TEXT NOT NULL DEFAULT 'owner'");
  }
  // Reset transient online flags on startup; live sockets mark devices online as they connect.
  db.exec('UPDATE devices SET is_online = 0');
  sqlite = db;
  return sqlite;
}

let sqlite = null;

// ---------------------------------------------------------------------------
// PostgreSQL schema (mirrors the SQLite schema; epoch-ms columns are BIGINT)
// ---------------------------------------------------------------------------
const PG_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('top_admin', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  last_login_at BIGINT,
  tokens_valid_after BIGINT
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
  last_seen_at BIGINT,
  paired_at BIGINT NOT NULL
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
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pairing_status ON pairing_sessions(status, expires_at);

CREATE TABLE IF NOT EXISTS admin_invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alias TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending', 'claimed', 'expired')),
  claimed_device_id TEXT,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_invites_status ON admin_invites(status, expires_at);

CREATE TABLE IF NOT EXISTS device_locations (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  accuracy DOUBLE PRECISION,
  altitude DOUBLE PRECISION,
  speed DOUBLE PRECISION,
  heading DOUBLE PRECISION,
  source TEXT,
  maps_open TEXT,
  maps_embed TEXT,
  recorded_at BIGINT NOT NULL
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
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS command_logs (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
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
  created_at BIGINT NOT NULL,
  completed_at BIGINT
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
  expires_at BIGINT,
  last_used_at BIGINT,
  revoked_at BIGINT,
  created_at BIGINT NOT NULL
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
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contact_created ON contact_messages(created_at DESC);

CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY,
  package_name TEXT NOT NULL,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'owner',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE(owner_user_id, package_name)
);

CREATE TABLE IF NOT EXISTS app_shares (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (app_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_app_shares_user ON app_shares(user_id);

CREATE TABLE IF NOT EXISTS app_versions (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  version_code INTEGER NOT NULL,
  version_name TEXT NOT NULL DEFAULT '',
  min_sdk INTEGER,
  file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  signer_sha256 TEXT,
  size_bytes BIGINT NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  UNIQUE(app_id, version_code)
);

CREATE INDEX IF NOT EXISTS idx_app_versions_app ON app_versions(app_id, version_code DESC);
CREATE INDEX IF NOT EXISTS idx_app_versions_sha ON app_versions(sha256);

CREATE TABLE IF NOT EXISTS device_app_inventory (
  device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  apps_json TEXT NOT NULL,
  reported_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  app_id TEXT REFERENCES apps(id) ON DELETE SET NULL,
  app_version_id TEXT REFERENCES app_versions(id) ON DELETE SET NULL,
  package_name TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  scheduled_at BIGINT,
  base_url TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS deployment_targets (
  id TEXT PRIMARY KEY,
  deployment_id TEXT NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  progress INTEGER,
  message TEXT NOT NULL DEFAULT '',
  error TEXT,
  command_id BIGINT,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at BIGINT,
  finished_at BIGINT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_deployments_creator ON deployments(created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deployment_targets_deployment ON deployment_targets(deployment_id);
CREATE INDEX IF NOT EXISTS idx_deployment_targets_command ON deployment_targets(device_id, command_id);
`;

let pool = null;
let initPromise = null;
let ready = false;

function getPool() {
  if (pool) return pool;
  const { Pool, types } = require('pg');
  // int8 (OID 20) epochs / counts arrive as strings by default; this codebase
  // treats them as JS numbers (all values are < 2^53).
  types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
  pool = new Pool({ connectionString: env.DATABASE_URL, max: 10 });
  pool.on('error', (err) => console.error('[db] pool error:', err.message));
  return pool;
}

// Columns added by historical migrations — ensured idempotently on both dialects.
const ENSURE_COLUMNS = [
  ['device_policies', 'password_locked', 'INTEGER NOT NULL DEFAULT 0'],
  ['command_logs', 'actor_type', "TEXT NOT NULL DEFAULT 'jwt'"],
  ['command_logs', 'api_key_id', 'TEXT'],
  ['deployments', 'scheduled_at', 'BIGINT'],
  ['deployments', 'base_url', 'TEXT'],
  ['users', 'tokens_valid_after', 'BIGINT'],
  ['apps', 'visibility', "TEXT NOT NULL DEFAULT 'owner'"],
];

async function initPostgres() {
  const p = getPool();
  await p.query(PG_SCHEMA_SQL);
  for (const [table, column, type] of ENSURE_COLUMNS) {
    const { rows } = await p.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
      [table, column],
    );
    if (!rows.length) {
      await p.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }
  // Reset transient online flags on startup; live sockets mark devices online as they connect.
  await p.query('UPDATE devices SET is_online = 0');
}

function initDb() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (isPostgres()) {
      await initPostgres();
    } else {
      initSqlite();
    }
    ready = true;
  })();
  return initPromise;
}

async function ensureReady() {
  if (!ready) await initDb();
}

function translateForPostgres(sql) {
  let out = sql;
  const insertOrIgnore = /INSERT\s+OR\s+IGNORE\s+INTO/i.test(out);
  if (insertOrIgnore) {
    out = out.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
  }
  out = out.replace(/GROUP_CONCAT\(([^)]+)\)/gi, "STRING_AGG($1::text, ',')");
  out = out.replace(/\browid\b/gi, 'id');
  out = out.replace(/\?/g, () => {
    translateForPostgres.n = (translateForPostgres.n || 0) + 1;
    return `$${translateForPostgres.n}`;
  });
  translateForPostgres.n = 0;
  out = out.trim();
  if (insertOrIgnore && !/ON\s+CONFLICT/i.test(out) && !/RETURNING/i.test(out)) {
    out += ' ON CONFLICT DO NOTHING';
  }
  return out;
}

async function query(sql, params = []) {
  await ensureReady();
  if (!isPostgres()) {
    return initSqlite().prepare(sql).all(...params);
  }
  const { rows } = await getPool().query(translateForPostgres(sql), params);
  return rows;
}

async function queryOne(sql, params = []) {
  await ensureReady();
  if (!isPostgres()) {
    return initSqlite().prepare(sql).get(...params) || null;
  }
  const { rows } = await getPool().query(translateForPostgres(sql), params);
  return rows[0] || null;
}

async function runStmt(sql, params = []) {
  await ensureReady();
  if (!isPostgres()) {
    const res = initSqlite().prepare(sql).run(...params);
    return { changes: Number(res.changes || 0), lastInsertRowid: res.lastInsertRowid };
  }
  let text = translateForPostgres(sql);
  // SQLite reports lastInsertRowid for INSERTs; on PostgreSQL the two
  // auto-increment tables resolve their new id via an implicit RETURNING.
  if (/^\s*INSERT\s+INTO\s+(device_locations|command_logs)\b/i.test(text) && !/RETURNING/i.test(text)) {
    text += ' RETURNING id';
  }
  const res = await getPool().query(text, params);
  return {
    changes: res.rowCount || 0,
    lastInsertRowid: res.rows && res.rows[0] && 'id' in res.rows[0] ? res.rows[0].id : undefined,
  };
}

// prepare() shim: repos keep their prepare(...).get/all/run call shape; every
// method returns a Promise in both dialects.
function prepare(sql) {
  return {
    get: (...params) => queryOne(sql, params),
    all: (...params) => query(sql, params),
    run: (...params) => runStmt(sql, params),
  };
}

// Legacy accessor kept for compatibility: always returns the shim above
// (SQLite is initialized synchronously on first use; PostgreSQL lazily via
// ensureReady()/initDb()).
function getDb() {
  if (!isPostgres()) initSqlite();
  return { prepare, exec: (sql) => execSql(sql) };
}

async function execSql(sql) {
  await ensureReady();
  if (!isPostgres()) {
    initSqlite().exec(sql);
    return;
  }
  await getPool().query(sql);
}

async function databaseSizeBytes() {
  try {
    if (isPostgres()) {
      const row = await queryOne('SELECT pg_database_size(current_database()) AS n');
      return Number(row?.n || 0);
    }
    const fs = require('fs');
    return fs.statSync(env.DB_PATH).size;
  } catch {
    return 0;
  }
}

async function closeDb() {
  try {
    await cache.closeCache();
  } catch {
    // ignore close errors
  }
  initPromise = null;
  ready = false;
  if (sqlite) {
    try {
      sqlite.close();
    } catch {
      // ignore close errors
    }
    sqlite = null;
  }
  if (pool) {
    try {
      await pool.end();
    } catch {
      // ignore close errors
    }
    pool = null;
  }
}

module.exports = {
  getDb,
  closeDb,
  initDb,
  isPostgres,
  query,
  queryOne,
  run: runStmt,
  execSql,
  prepare,
  databaseSizeBytes,
};
