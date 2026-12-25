'use strict';

const { getDb } = require('../database');

const SENSITIVE_KEYS = new Set(['pin', 'password', 'newPassword', 'confirmPassword', 'b64', 'token']);

function redactArgs(args) {
  if (!args || typeof args !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    if (SENSITIVE_KEYS.has(k)) {
      out[k] = k === 'b64' ? `[base64:${String(v || '').length} chars]` : '[REDACTED]';
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function createLog({ deviceId, actorUserId, actorEmail, actorRole, actorType = 'jwt', apiKeyId = null, cmd, args }) {
  const res = await getDb()
    .prepare(
      `INSERT INTO command_logs (
         device_id, actor_user_id, actor_email, actor_role, actor_type, api_key_id, cmd, args_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      deviceId,
      actorUserId || null,
      actorEmail || null,
      actorRole || null,
      actorType === 'api_key' ? 'api_key' : 'jwt',
      apiKeyId || null,
      cmd,
      JSON.stringify(redactArgs(args)),
      Date.now(),
    );
  return Number(res.lastInsertRowid);
}

async function finishLog(logId, { ok, resultSummary = null, error = null }) {
  if (!logId) return;
  await getDb()
    .prepare(
      `UPDATE command_logs
       SET ok = ?, result_summary = ?, error = ?, completed_at = ?
       WHERE id = ?`,
    )
    .run(ok ? 1 : 0, resultSummary, error, Date.now(), logId);
}

function formatLog(row) {
  return {
    id: row.id,
    deviceId: row.device_id,
    deviceModel: row.device_model || undefined,
    deviceAlias: row.device_alias || undefined,
    actorUserId: row.actor_user_id,
    actorEmail: row.actor_email,
    actorRole: row.actor_role,
    actorType: row.actor_type || 'jwt',
    apiKeyId: row.api_key_id || null,
    cmd: row.cmd,
    args: row.args_json ? JSON.parse(row.args_json) : {},
    ok: row.ok == null ? null : Boolean(row.ok),
    resultSummary: row.result_summary || null,
    error: row.error || null,
    createdAt: row.created_at,
    completedAt: row.completed_at || null,
  };
}

async function listByDevice(deviceId, limit = 50) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const rows = await getDb()
    .prepare(
      `SELECT * FROM command_logs
       WHERE device_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
    )
    .all(deviceId, safeLimit);
  return rows.map(formatLog);
}

async function listGlobalAudit(limit = 100) {
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
  const rows = await getDb()
    .prepare(
      `SELECT l.*, d.model AS device_model, d.alias AS device_alias
       FROM command_logs l
       LEFT JOIN devices d ON d.id = l.device_id
       ORDER BY l.created_at DESC, l.id DESC
       LIMIT ?`,
    )
    .all(safeLimit);
  return rows.map(formatLog);
}

module.exports = {
  createLog,
  finishLog,
  listByDevice,
  listGlobalAudit,
};
