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

function findDeploymentRaw(id) {
  return getDb().prepare('SELECT * FROM deployments WHERE id = ?').get(id) || null;
}

function findTargetRaw(id) {
  return getDb().prepare('SELECT * FROM deployment_targets WHERE id = ?').get(id) || null;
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

function refreshDeploymentStatus(deploymentId) {
  const dep = findDeploymentRaw(deploymentId);
  if (!dep) return null;
  if (dep.scheduled_at && dep.scheduled_at > Date.now()) return getDeployment(deploymentId);
  const targets = getDb().prepare('SELECT status FROM deployment_targets WHERE deployment_id = ?').all(deploymentId);
  const status = computeDeploymentStatus(targets);
  if (status !== dep.status) {
    getDb().prepare('UPDATE deployments SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, Date.now(), deploymentId);
  }
  return getDeployment(deploymentId);
}

function getDeployment(id) {
  const row = findDeploymentRaw(id);
  if (!row) return null;
  const targets = listTargets(id);
  return { ...formatDeployment(row), counts: countsFor(targets), targets };
}

function listDeploymentsForUser(user) {
  const rows = user.role === 'top_admin'
    ? getDb().prepare('SELECT * FROM deployments ORDER BY created_at DESC LIMIT 200').all()
    : getDb().prepare('SELECT * FROM deployments WHERE created_by = ? ORDER BY created_at DESC LIMIT 200').all(user.id);
  return rows.map((row) => {
    const targets = listTargets(row.id);
    return { ...formatDeployment(row), counts: countsFor(targets) };
  });
}

function createDeployment({ appId, appVersionId, packageName, action, userId, scheduledAt = null, baseUrl = null }) {
  const id = crypto.randomUUID();
  const now = Date.now();
  getDb().prepare(`
    INSERT INTO deployments (id, app_id, app_version_id, package_name, action, status, scheduled_at, base_url, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
  `).run(id, appId || null, appVersionId || null, packageName, action, scheduledAt || null, baseUrl || null, userId || null, now, now);
  return findDeploymentRaw(id);
}

function claimDueDeployments(nowMs) {
  const due = getDb().prepare('SELECT * FROM deployments WHERE scheduled_at IS NOT NULL AND scheduled_at <= ? ORDER BY scheduled_at ASC')
    .all(nowMs);
  const claimed = [];
  for (const row of due) {
    const res = getDb().prepare(`
      UPDATE deployments SET scheduled_at = NULL, status = 'running', updated_at = ?
      WHERE id = ? AND scheduled_at IS NOT NULL AND scheduled_at <= ?
    `).run(nowMs, row.id, nowMs);
    if (Number(res.changes) === 1) claimed.push(findDeploymentRaw(row.id));
  }
  return claimed;
}

function createTargets(deploymentId, deviceIds) {
  const now = Date.now();
  const insert = getDb().prepare(`
    INSERT INTO deployment_targets (id, deployment_id, device_id, status, progress, message, attempts, created_at, updated_at)
    VALUES (?, ?, ?, 'pending', NULL, '', 0, ?, ?)
  `);
  const targets = [];
  for (const deviceId of deviceIds) {
    const id = crypto.randomUUID();
    insert.run(id, deploymentId, deviceId, now, now);
    targets.push(findTargetRaw(id));
  }
  return targets;
}

function listTargets(deploymentId) {
  return getDb().prepare('SELECT * FROM deployment_targets WHERE deployment_id = ? ORDER BY created_at ASC')
    .all(deploymentId).map(formatTarget);
}

function listTargetRows(deploymentId) {
  return getDb().prepare('SELECT * FROM deployment_targets WHERE deployment_id = ? ORDER BY created_at ASC')
    .all(deploymentId);
}

function findTargetById(id) {
  const row = findTargetRaw(id);
  return row ? formatTarget(row) : null;
}

function findTargetByCommand(deviceId, commandId) {
  if (!Number.isInteger(commandId)) return null;
  return getDb().prepare('SELECT * FROM deployment_targets WHERE device_id = ? AND command_id = ? ORDER BY updated_at DESC LIMIT 1')
    .get(deviceId, commandId) || null;
}

function markDispatchStarted(targetId, commandId) {
  getDb().prepare(`
    UPDATE deployment_targets
    SET command_id = ?, attempts = attempts + 1, started_at = COALESCE(started_at, ?), updated_at = ?
    WHERE id = ?
  `).run(commandId, Date.now(), Date.now(), targetId);
}

function updateTargetProgress(targetId, { status, message, progress }) {
  getDb().prepare(`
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

function finishTarget(targetId, status, message, error) {
  const now = Date.now();
  getDb().prepare(`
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

function resetTargetForRetry(targetId) {
  getDb().prepare(`
    UPDATE deployment_targets
    SET status = 'pending', progress = NULL, message = '', error = NULL,
        command_id = NULL, finished_at = NULL, updated_at = ?
    WHERE id = ?
  `).run(Date.now(), targetId);
}

function expireStaleTargets(beforeMs) {
  const placeholders = ACTIVE_STATUSES.map(() => '?').join(', ');
  const rows = getDb().prepare(`
    SELECT t.id, t.deployment_id
    FROM deployment_targets t
    JOIN deployments d ON d.id = t.deployment_id
    WHERE t.status IN (${placeholders})
      AND t.updated_at < ?
      AND d.scheduled_at IS NULL
  `).all(...ACTIVE_STATUSES, beforeMs);
  let expired = 0;
  for (const row of rows) {
    finishTarget(row.id, 'failed', 'Interrupted — no progress for 20 minutes (the server may have restarted)', 'stale active target expired');
    refreshDeploymentStatus(row.deployment_id);
    expired += 1;
  }
  return expired;
}

function cancelPendingTargets(deploymentId) {
  const now = Date.now();
  getDb().prepare('UPDATE deployments SET scheduled_at = NULL, updated_at = ? WHERE id = ?').run(now, deploymentId);
  getDb().prepare(`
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
