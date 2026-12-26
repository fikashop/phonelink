'use strict';

const crypto = require('crypto');
const { getDb } = require('../database');

const ACTIVE_STATUSES = ['pending', 'downloading', 'verifying', 'installing', 'awaiting_user_confirmation', 'uninstalling'];
const SUCCESS_STATUSES = ['installed', 'uninstalled'];

function formatDeployment(row) {
  if (!row) return null;
  return {
    id: row.id,
    appId: row.app_id || null,
    appVersionId: row.app_version_id || null,
    packageName: row.package_name,
    action: row.action,
    status: row.status,
    scheduledAt: row.scheduled_at || null,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatTarget(row) {
  if (!row) return null;
  return {
    id: row.id,
    deploymentId: row.deployment_id,
    deviceId: row.device_id,
    status: row.status,
    progress: row.progress ?? null,
    message: row.message || '',
    error: row.error || null,
    commandId: row.command_id ?? null,
    attempts: row.attempts,
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function findDeploymentRaw(id) {
  return await getDb().prepare('SELECT * FROM deployments WHERE id = ?').get(id) || null;
}

async function findTargetRaw(id) {
  return await getDb().prepare('SELECT * FROM deployment_targets WHERE id = ?').get(id) || null;
}

function computeDeploymentStatus(targets) {
  if (!targets.length) return 'pending';
  if (targets.some((t) => ACTIVE_STATUSES.includes(t.status))) return 'running';
  const successes = targets.filter((t) => SUCCESS_STATUSES.includes(t.status)).length;
  const failures = targets.filter((t) => t.status === 'failed').length;
  const cancelled = targets.filter((t) => t.status === 'cancelled').length;
  if (successes > 0 && (failures > 0 || cancelled > 0)) return 'completed_with_failures';
  if (successes > 0) return 'completed';
  if (cancelled > 0 && failures === 0) return 'cancelled';
  return 'failed';
}

function countsFor(targets) {
  const counts = { total: targets.length, active: 0, installed: 0, uninstalled: 0, failed: 0, cancelled: 0 };
  for (const t of targets) {
    if (ACTIVE_STATUSES.includes(t.status)) counts.active += 1;
    else if (t.status === 'installed') counts.installed += 1;
    else if (t.status === 'uninstalled') counts.uninstalled += 1;
    else if (t.status === 'failed') counts.failed += 1;
    else if (t.status === 'cancelled') counts.cancelled += 1;
  }
  return counts;
}

async function refreshDeploymentStatus(deploymentId) {
  const dep = await findDeploymentRaw(deploymentId);
  if (!dep) return null;
  if (dep.scheduled_at && dep.scheduled_at > Date.now()) return await getDeployment(deploymentId);
  const targets = await getDb().prepare('SELECT status FROM deployment_targets WHERE deployment_id = ?').all(deploymentId);
  const status = computeDeploymentStatus(targets);
  if (status !== dep.status) {
    await getDb().prepare('UPDATE deployments SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, Date.now(), deploymentId);
  }
  return await getDeployment(deploymentId);
}

async function getDeployment(id) {
  const row = await findDeploymentRaw(id);
  if (!row) return null;
  const targets = await listTargets(id);
  return { ...formatDeployment(row), counts: countsFor(targets), targets };
}

async function listDeploymentsForUser(user) {
  const rows = user.role === 'top_admin'
    ? await getDb().prepare('SELECT * FROM deployments ORDER BY created_at DESC LIMIT 200').all()
    : await getDb().prepare('SELECT * FROM deployments WHERE created_by = ? ORDER BY created_at DESC LIMIT 200').all(user.id);
  if (!rows.length) return [];
  // One batch query for all target statuses instead of one per deployment.
  const placeholders = rows.map(() => '?').join(', ');
  const targetRows = await getDb()
    .prepare(`SELECT deployment_id, status FROM deployment_targets WHERE deployment_id IN (${placeholders})`)
    .all(...rows.map((r) => r.id));
  const targetsByDeployment = new Map(rows.map((r) => [r.id, []]));
  for (const t of targetRows) {
    const list = targetsByDeployment.get(t.deployment_id);
    if (list) list.push({ status: t.status });
  }
  return rows.map((row) => ({
    ...formatDeployment(row),
    counts: countsFor(targetsByDeployment.get(row.id) || []),
  }));
}

async function createDeployment({ appId, appVersionId, packageName, action, userId, scheduledAt = null, baseUrl = null }) {
  const id = crypto.randomUUID();
  const now = Date.now();
  await getDb().prepare(`
    INSERT INTO deployments (id, app_id, app_version_id, package_name, action, status, scheduled_at, base_url, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
  `).run(id, appId || null, appVersionId || null, packageName, action, scheduledAt || null, baseUrl || null, userId || null, now, now);
  return await findDeploymentRaw(id);
}

async function claimDueDeployments(nowMs) {
  const due = await getDb().prepare('SELECT * FROM deployments WHERE scheduled_at IS NOT NULL AND scheduled_at <= ? ORDER BY scheduled_at ASC')
    .all(nowMs);
  const claimed = [];
  for (const row of due) {
    const res = await getDb().prepare(`
      UPDATE deployments SET scheduled_at = NULL, status = 'running', updated_at = ?
      WHERE id = ? AND scheduled_at IS NOT NULL AND scheduled_at <= ?
    `).run(nowMs, row.id, nowMs);
    if (Number(res.changes) === 1) claimed.push(await findDeploymentRaw(row.id));
  }
  return claimed;
}

async function createTargets(deploymentId, deviceIds) {
  const now = Date.now();
  const insert = await getDb().prepare(`
    INSERT INTO deployment_targets (id, deployment_id, device_id, status, progress, message, attempts, created_at, updated_at)
    VALUES (?, ?, ?, 'pending', NULL, '', 0, ?, ?)
  `);
  const targets = [];
  for (const deviceId of deviceIds) {
    const id = crypto.randomUUID();
    await insert.run(id, deploymentId, deviceId, now, now);
    targets.push(await findTargetRaw(id));
  }
  return targets;
}

async function listTargets(deploymentId) {
  const rows = await getDb().prepare('SELECT * FROM deployment_targets WHERE deployment_id = ? ORDER BY created_at ASC')
    .all(deploymentId);
  return rows.map(formatTarget);
}

async function listTargetRows(deploymentId) {
  return await getDb().prepare('SELECT * FROM deployment_targets WHERE deployment_id = ? ORDER BY created_at ASC')
    .all(deploymentId);
}

async function findTargetById(id) {
  const row = await findTargetRaw(id);
  return row ? formatTarget(row) : null;
}

async function findTargetByCommand(deviceId, commandId) {
  if (!Number.isInteger(commandId)) return null;
  return await getDb().prepare('SELECT * FROM deployment_targets WHERE device_id = ? AND command_id = ? ORDER BY updated_at DESC LIMIT 1')
    .get(deviceId, commandId) || null;
}

async function markDispatchStarted(targetId, commandId) {
  await getDb().prepare(`
    UPDATE deployment_targets
    SET command_id = ?, attempts = attempts + 1, started_at = COALESCE(started_at, ?), updated_at = ?
    WHERE id = ?
  `).run(commandId, Date.now(), Date.now(), targetId);
}

async function updateTargetProgress(targetId, { status, message, progress }) {
  await getDb().prepare(`
    UPDATE deployment_targets
    SET status = ?, message = ?, progress = ?, updated_at = ?
    WHERE id = ?
  `).run(
    status,
    String(message || '').slice(0, 500),
    progress == null ? null : Math.max(0, Math.min(100, Number(progress) || 0)),
    Date.now(),
    targetId,
  );
}

async function finishTarget(targetId, status, message, error) {
  const now = Date.now();
  await getDb().prepare(`
    UPDATE deployment_targets
    SET status = ?, message = ?, error = ?, progress = ?, finished_at = ?, updated_at = ?
    WHERE id = ?
  `).run(
    status,
    String(message || '').slice(0, 500),
    error ? String(error).slice(0, 1000) : null,
    SUCCESS_STATUSES.includes(status) ? 100 : null,
    now,
    now,
    targetId,
  );
}

async function resetTargetForRetry(targetId) {
  await getDb().prepare(`
    UPDATE deployment_targets
    SET status = 'pending', progress = NULL, message = '', error = NULL,
        command_id = NULL, finished_at = NULL, updated_at = ?
    WHERE id = ?
  `).run(Date.now(), targetId);
}

async function expireStaleTargets(beforeMs) {
  const placeholders = ACTIVE_STATUSES.map(() => '?').join(', ');
  const rows = await getDb().prepare(`
    SELECT t.id, t.deployment_id
    FROM deployment_targets t
    JOIN deployments d ON d.id = t.deployment_id
    WHERE t.status IN (${placeholders})
      AND t.updated_at < ?
      AND d.scheduled_at IS NULL
  `).all(...ACTIVE_STATUSES, beforeMs);
  let expired = 0;
  for (const row of rows) {
    await finishTarget(row.id, 'failed', 'Interrupted — no progress for 20 minutes (the server may have restarted)', 'stale active target expired');
    await refreshDeploymentStatus(row.deployment_id);
    expired += 1;
  }
  return expired;
}

async function cancelPendingTargets(deploymentId) {
  const now = Date.now();
  await getDb().prepare('UPDATE deployments SET scheduled_at = NULL, updated_at = ? WHERE id = ?').run(now, deploymentId);
  await getDb().prepare(`
    UPDATE deployment_targets
    SET status = 'cancelled', message = 'Cancelled before dispatch', finished_at = ?, updated_at = ?
    WHERE deployment_id = ? AND status = 'pending'
  `).run(now, now, deploymentId);
}

module.exports = {
  ACTIVE_STATUSES,
  computeDeploymentStatus,
  formatDeployment,
  formatTarget,
  findDeploymentRaw,
  findTargetRaw,
  createDeployment,
  createTargets,
  listTargets,
  listTargetRows,
  findTargetById,
  findTargetByCommand,
  getDeployment,
  listDeploymentsForUser,
  refreshDeploymentStatus,
  markDispatchStarted,
  updateTargetProgress,
  finishTarget,
  resetTargetForRetry,
  cancelPendingTargets,
  claimDueDeployments,
  expireStaleTargets,
};
