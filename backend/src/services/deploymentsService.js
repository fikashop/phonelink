'use strict';

const appsRepo = require('../db/repositories/appsRepo');
const devicesRepo = require('../db/repositories/devicesRepo');
const deploymentsRepo = require('../db/repositories/deploymentsRepo');
const usersRepo = require('../db/repositories/usersRepo');
const apkService = require('./apkService');
const { sendRawCommand } = require('./commandDispatcher');
const { canAccessDevice } = require('../auth/middleware');
const { signJwt } = require('../auth/jwt');

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function assertDeploymentAccess(user, deploymentRaw) {
  if (user.role !== 'top_admin' && deploymentRaw.created_by !== user.id) {
    throw httpError(403, 'forbidden');
  }
}

const MAX_CONCURRENT_DISPATCHES = 5;
let activeDispatches = 0;
const dispatchWaiters = [];

function acquireDispatchSlot() {
  return new Promise((resolve) => {
    if (activeDispatches < MAX_CONCURRENT_DISPATCHES) {
      activeDispatches += 1;
      resolve();
    } else {
      dispatchWaiters.push(() => { activeDispatches += 1; resolve(); });
    }
  });
}

function releaseDispatchSlot() {
  activeDispatches = Math.max(0, activeDispatches - 1);
  const next = dispatchWaiters.shift();
  if (next) next();
}

async function dispatchTarget(targetRaw, deploymentRaw, actor, baseUrl) {
  await acquireDispatchSlot();
  try {
    await dispatchTargetInner(targetRaw, deploymentRaw, actor, baseUrl);
  } finally {
    releaseDispatchSlot();
  }
}

async function dispatchTargetInner(targetRaw, deploymentRaw, actor, baseUrl) {
  const targetId = targetRaw.id;
  try {
    const device = await devicesRepo.findById(targetRaw.device_id);
    if (!device) throw httpError(404, 'device not found');

    const isInstall = deploymentRaw.action !== 'uninstall';
    let args;
    if (isInstall) {
      const version = await appsRepo.findVersionById(deploymentRaw.app_version_id);
      if (!version) throw httpError(404, 'application version not found');
      const downloadToken = signJwt(
        { sub: targetRaw.device_id, scope: 'app_download', versionId: version.id },
        6 * 3600,
      );
      args = {
        packageName: deploymentRaw.package_name,
        versionId: version.id,
        url: `${baseUrl || deploymentRaw.base_url || ''}/api/app-versions/${version.id}/download?token=${encodeURIComponent(downloadToken)}`,
        sha256: version.sha256,
        signerSha256: version.signerSha256 || '',
        versionCode: version.versionCode,
        versionName: version.versionName,
        minSdk: version.minSdk || 0,
        sizeBytes: version.sizeBytes,
      };
    } else {
      args = { packageName: deploymentRaw.package_name };
    }

    await deploymentsRepo.updateTargetProgress(targetId, { status: 'pending', message: 'Dispatching…', progress: 0 });
    await sendRawCommand({
      deviceId: targetRaw.device_id,
      actor,
      cmd: isInstall ? 'app_install' : 'app_uninstall',
      args,
      timeoutMs: isInstall ? 600000 : 300000,
      deploymentTargetId: targetId,
      onCommandSent: (commandId) => { deploymentsRepo.markDispatchStarted(targetId, commandId).catch(() => {}); },
    });
    // Completion is recorded by the dispatcher side-effect (handleDeviceResult)
    // before the command promise resolves.
  } catch (err) {
    const fresh = await deploymentsRepo.findTargetRaw(targetId);
    const terminal = ['installed', 'uninstalled', 'failed', 'cancelled'].includes(fresh?.status);
    if (fresh && !terminal) {
      await deploymentsRepo.finishTarget(targetId, 'failed', '', err.message || 'dispatch failed');
      await deploymentsRepo.refreshDeploymentStatus(deploymentRaw.id);
    }
  }
}

function fireTarget(targetRaw, deploymentRaw, actor, baseUrl) {
  dispatchTarget(targetRaw, deploymentRaw, actor, baseUrl).catch(() => {});
}

async function createDeployment({ actor, body, baseUrl }) {
  const action = String(body?.action || 'install');
  if (!['install', 'update', 'uninstall'].includes(action)) {
    throw httpError(400, "action must be 'install', 'update' or 'uninstall'");
  }

  let app = null;
  let version = null;
  let packageName = '';
  if (action !== 'uninstall') {
    const versionId = body.appVersionId || body.versionId;
    if (!versionId) throw httpError(400, 'appVersionId is required for install/update deployments');
    version = await appsRepo.findVersionById(versionId);
    if (!version) throw httpError(404, 'application version not found');
    app = await appsRepo.findAppById(version.appId);
    if (!app) throw httpError(404, 'application not found');
    if (!await appsRepo.canUserSeeApp(actor, app)) {
      throw httpError(403, 'application is not available to your account');
    }
    packageName = app.package_name;
  } else if (body.appId) {
    app = await appsRepo.findAppById(body.appId);
    if (!app) throw httpError(404, 'application not found');
    if (!await appsRepo.canUserSeeApp(actor, app)) {
      throw httpError(403, 'application is not available to your account');
    }
    packageName = app.package_name;
  } else if (body.packageName) {
    packageName = String(body.packageName).trim().slice(0, 255);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(packageName)) {
      throw httpError(400, 'packageName is invalid');
    }
  } else {
    throw httpError(400, 'appId or packageName is required for uninstall deployments');
  }

  const rawIds = Array.isArray(body.deviceIds) ? body.deviceIds : [];
  const deviceIds = [...new Set(rawIds.map((v) => String(v)) )].filter(Boolean);
  if (!deviceIds.length) throw httpError(400, 'deviceIds must be a non-empty array');
  if (deviceIds.length > 500) throw httpError(400, 'deviceIds is limited to 500 devices per deployment');

  for (const deviceId of deviceIds) {
    const device = await devicesRepo.findById(deviceId);
    if (!device) throw httpError(404, `device not found: ${deviceId}`);
    if (!canAccessDevice(actor, device)) throw httpError(403, `device not accessible: ${deviceId}`);
  }

  let scheduledAt = null;
  if (body.scheduledAt != null && body.scheduledAt !== '') {
    const when = typeof body.scheduledAt === 'number'
      ? body.scheduledAt
      : Date.parse(String(body.scheduledAt));
    if (!Number.isFinite(when)) throw httpError(400, 'scheduledAt must be a valid date/time');
    if (when > Date.now() + 1000) {
      if (when > Date.now() + 366 * 86400000) throw httpError(400, 'scheduledAt is too far in the future (max 366 days)');
      scheduledAt = when;
    }
    // Past/now timestamps fall through to immediate dispatch.
  }

  const deployment = await deploymentsRepo.createDeployment({
    appId: app?.id || null,
    appVersionId: version?.id || null,
    packageName,
    action,
    userId: actor.id,
    scheduledAt,
    baseUrl: baseUrl || null,
  });
  const targets = await deploymentsRepo.createTargets(deployment.id, deviceIds);
  if (!scheduledAt) {
    for (const target of targets) {
      fireTarget(target, deployment, actor, baseUrl);
    }
  }
  return await deploymentsRepo.getDeployment(deployment.id);
}

async function getDeploymentForUser(actor, id) {
  const raw = await deploymentsRepo.findDeploymentRaw(id);
  if (!raw) throw httpError(404, 'deployment not found');
  assertDeploymentAccess(actor, raw);
  return await deploymentsRepo.getDeployment(id);
}

async function listDeploymentsForUser(user) {
  return await deploymentsRepo.listDeploymentsForUser(user);
}

async function cancelDeployment(actor, id) {
  const raw = await deploymentsRepo.findDeploymentRaw(id);
  if (!raw) throw httpError(404, 'deployment not found');
  assertDeploymentAccess(actor, raw);
  await deploymentsRepo.cancelPendingTargets(id);
  return await deploymentsRepo.refreshDeploymentStatus(id);
}

async function retryFailed(actor, id, baseUrl) {
  const raw = await deploymentsRepo.findDeploymentRaw(id);
  if (!raw) throw httpError(404, 'deployment not found');
  assertDeploymentAccess(actor, raw);
  const failed = (await deploymentsRepo.listTargetRows(id)).filter((t) => t.status === 'failed');
  for (const target of failed) {
    await deploymentsRepo.resetTargetForRetry(target.id);
    fireTarget(await deploymentsRepo.findTargetRaw(target.id), raw, actor, baseUrl);
  }
  return await deploymentsRepo.refreshDeploymentStatus(id);
}

// ── Scheduler: due scheduled deployments + orphan blob sweep ────────────
let schedulerTimer = null;
let sweepRunning = false;

async function runSchedulerTick() {
  try {
    const expired = await deploymentsRepo.expireStaleTargets(Date.now() - 20 * 60 * 1000);
    if (expired > 0) console.log(`[deployments] expired ${expired} stale active target(s)`);
    const due = await deploymentsRepo.claimDueDeployments(Date.now());
    for (const dep of due) {
      const actor = dep.created_by ? await usersRepo.findById(dep.created_by) : null;
      const targets = (await deploymentsRepo.listTargetRows(dep.id)).filter((t) => t.status === 'pending');
      if (!actor) {
        for (const t of targets) {
          await deploymentsRepo.finishTarget(t.id, 'failed', '', 'Deployment creator account no longer exists');
        }
        await deploymentsRepo.refreshDeploymentStatus(dep.id);
        continue;
      }
      for (const t of targets) {
        fireTarget(t, dep, actor, dep.base_url || '');
      }
    }
  } catch (err) {
    console.error('[deployments] scheduler tick failed:', err.message);
  }

  if (!sweepRunning) {
    sweepRunning = true;
    try {
      const removed = apkService.cleanupOrphanBlobs(await appsRepo.listVersionShas());
      if (removed > 0) console.log(`[deployments] cleaned up ${removed} orphan APK blob(s)`);
    } catch (err) {
      console.error('[deployments] orphan cleanup failed:', err.message);
    } finally {
      sweepRunning = false;
    }
  }
}

function startScheduler() {
  if (schedulerTimer) return schedulerTimer;
  runSchedulerTick();
  schedulerTimer = setInterval(runSchedulerTick, 3000);
  schedulerTimer.unref?.();
  return schedulerTimer;
}

module.exports = {
  createDeployment,
  getDeploymentForUser,
  listDeploymentsForUser,
  cancelDeployment,
  retryFailed,
  startScheduler,
  runSchedulerTick,
};
