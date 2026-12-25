'use strict';

// One-off migration: copy every PhoneLink table from the SQLite file into
// PostgreSQL (schema is created by the dual-mode database layer first).
//
// Usage:
//   PHONELINK_DATABASE_URL='postgresql:///phonelink?host=/var/run/postgresql' \
//     node backend/scripts/migrate-sqlite-to-pg.js [--sqlite <path>] [--truncate]
//
// - The SQLite file is opened read-only; the running relay should be stopped
//   (or at least quiesced) during the copy so no writes are missed.
// - Without --truncate the script aborts if any target table is non-empty.
// - Copies happen in FK order inside a single transaction; per-table row
//   counts are verified afterwards.

const path = require('path');

const args = process.argv.slice(2);
let sqlitePath = process.env.PHONELINK_DB_PATH || path.join(__dirname, '..', 'data', 'phonelink.db');
let truncate = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--sqlite') sqlitePath = args[++i];
  else if (args[i] === '--truncate') truncate = true;
  else if (args[i].startsWith('postgresql://') || args[i].startsWith('postgres://')) {
    process.env.PHONELINK_DATABASE_URL = args[i];
  }
}
if (!process.env.PHONELINK_DATABASE_URL) {
  console.error('PHONELINK_DATABASE_URL is required (or pass a postgresql:// URL argument)');
  process.exit(1);
}

const { DatabaseSync } = require('node:sqlite');
const { Client } = require('pg');
const { initDb, closeDb } = require('../src/db/database');

// Parent-before-child order satisfying every foreign key.
const TABLES = [
  'users',
  'devices',
  'pairing_sessions',
  'admin_invites',
  'device_locations',
  'device_policies',
  'command_logs',
  'api_keys',
  'contact_messages',
  'apps',
  'app_shares',
  'app_versions',
  'device_app_inventory',
  'deployments',
  'deployment_targets',
];

async function main() {
  await initDb(); // creates the PostgreSQL schema if needed
  await closeDb();

  let sqlite;
  try {
    sqlite = new DatabaseSync(path.resolve(sqlitePath), { readOnly: true });
  } catch {
    sqlite = new DatabaseSync(path.resolve(sqlitePath));
  }

  const client = new Client({ connectionString: process.env.PHONELINK_DATABASE_URL });
  await client.connect();
  try {
    const { rows: pgColumns } = await client.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [TABLES],
    );
    const columnsByTable = new Map(TABLES.map((t) => [t, new Set()]));
    for (const r of pgColumns) columnsByTable.get(r.table_name)?.add(r.column_name);

    await client.query('BEGIN');
    try {
      const nonEmpty = [];
      for (const table of TABLES) {
        const { rows } = await client.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
        if (rows[0].n > 0) nonEmpty.push(table);
      }
      if (nonEmpty.length && !truncate) {
        throw new Error(`target tables already contain data: ${nonEmpty.join(', ')} (rerun with --truncate to overwrite)`);
      }
      if (truncate) {
        await client.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
      }

      const summary = [];
      for (const table of TABLES) {
        const sqliteColumns = sqlite.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
        const pgColumnsForTable = columnsByTable.get(table) || new Set();
        const columns = sqliteColumns.filter((c) => pgColumnsForTable.has(c));
        const rows = sqlite.prepare(`SELECT ${columns.join(', ')} FROM ${table}`).all();
        if (rows.length) {
          const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
          const insert = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`;
          for (const row of rows) {
            await client.query(insert, columns.map((c) => row[c]));
          }
        } else {
          summary.push(`${table}: 0`);
          continue;
        }
        const { rows: countRows } = await client.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
        if (countRows[0].n !== rows.length) {
          throw new Error(`row count mismatch for ${table}: sqlite=${rows.length} postgres=${countRows[0].n}`);
        }
        summary.push(`${table}: ${rows.length}`);
      }

      // Resync identity sequences for the auto-increment tables.
      for (const table of ['device_locations', 'command_logs']) {
        await client.query(
          `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1))`,
        );
      }
      await client.query('COMMIT');
      console.log(`migration complete (${path.resolve(sqlitePath)} -> PostgreSQL)`);
      for (const line of summary) console.log(`  ${line}`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  } finally {
    await client.end();
    sqlite.close();
  }
}

main().catch((err) => {
  console.error('migration failed:', err.message);
  process.exit(1);
});
