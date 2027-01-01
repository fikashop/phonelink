'use strict';

const { verifyPassword } = require('../auth/password');
const devicesRepo = require('../db/repositories/devicesRepo');
const locationsRepo = require('../db/repositories/locationsRepo');
const commandsRepo = require('../db/repositories/commandsRepo');
const policiesRepo = require('../db/repositories/policiesRepo');
const deviceAppsRepo = require('../db/repositories/deviceAppsRepo');
const deploymentsRepo = require('../db/repositories/deploymentsRepo');
const registry = require('./deviceRegistry');

// Map<cmdId, { resolve, reject, timer, logId, deviceId, adminId, actor, cmd, args, adminWs, clientCmdId }>
const pendingCommands = new Map();

const DESTRUCTIVE_PASSWORD_CMDS = new Set(['wipe_data']);

// Commands an API key may never run, matched against the *resolved* command
// name (after CMD_ALIASES below), so aliases like `wipe`/`set_pin`/`restart`
// are covered too. Includes destructive/policy commands and sensitive file /
// clipboard reads. Everything else (ring, lock, locate, toast, volume,
// screen control, taps, fs_list, ...) remains available to command-scoped keys.
const API_KEY_BLOCKED_CMDS = new Set([
  'wipe_data',
  'set_lock_password',
  'lock_password_changes',
  'unlock_password_changes',
  'set_password_rules',
  'unlock',
  'reboot',
  'shutdown',
  'location_on',
  'location_off',
  'storage_grant',
  'clipboard_get',
  'clipboard_set',
  'fs_write',
  'fs_delete',
  'fs_rename',
  'fs_mkdir',
  'app_install',
  'app_uninstall',
  'fs_read',
  'fs_chunk',
  'accessibility_on',
  'accessibility_off',
]);

// Read-only DPC status commands an API key may run; all other dpc_* commands
// mutate device policy and are blocked.
const API_KEY_ALLOWED_DPC_CMDS = new Set([
  'dpc_status',
  'dpc_accessibility_status',
  'dpc_audit_logs',
  'dpc_provision_command',
]);

function isBlockedForApiKey(resolvedCmd) {
  if (!resolvedCmd) return true;
  if (API_KEY_BLOCKED_CMDS.has(resolvedCmd)) return true;
  if (resolvedCmd.startsWith('dpc_')) return !API_KEY_ALLOWED_DPC_CMDS.has(resolvedCmd);
  return false;
}

// Translate web/legacy command names to what the native phone module actually handles
const CMD_ALIASES = {
  ring:           'vibrate',
  ring_stop:      'vibrate_stop',
  password_rules: 'set_password_rules',
  set_pin:        'set_lock_password',
  wipe:           'wipe_data',
  restart:        'reboot',
  grants:         'admin_status',
  locate_on:      'location_on',
  locate_off:     'location_off',
  enable_location:  'location_on',
  disable_location: 'location_off',
  location_status:  'location_status',
};

// The `locate` command returns the fix directly; `location_on` nests it under `location`.
function locationFromResult(cmd, data) {
  if (!data || typeof data !== 'object') return null;
  const loc = cmd === 'locate' ? data : data.location;
  if (!loc || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') return null;
  return loc;
}

function resolveCmd(rawCmd, rawArgs) {
  const cmd = CMD_ALIASES[rawCmd] || rawCmd;
  let args = rawArgs || {};
  // Reshape args where the alias changes the field names
  if (rawCmd === 'set_pin') {
    args = { password: rawArgs.pin ?? rawArgs.password ?? '' };
  } else if (rawCmd === 'password_rules') {
    args = { minLength: rawArgs.minLength ?? 6, pinOnly: rawArgs.pinOnly ?? true };
  } else if (rawCmd === 'wipe') {
    args = { wipeExternal: true };
  }
  return { cmd, args };
}

function summarizeResult(cmd, data) {
  if (!data || typeof data !== 'object') return 'ok';
  const loc = locationFromResult(cmd, data);
  if (loc) {
    return `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`;
  }
  if (cmd === 'location_on' || cmd === 'location_off') {
    return data.result === 'applied' ? `${cmd === 'location_on' ? 'enabled' : 'disabled'} (${data.method})` : String(data.reason || 'ok');
  }
  if (cmd === 'lock_password_changes') {
    return data.passwordChangesLocked ? 'locked + password frozen' : `locked; ${data.warning || 'policy only'}`;
  }
  if (cmd === 'unlock_password_changes') {
    return data.passwordChangesLocked ? `still frozen; ${data.warning || 'policy unchanged'}` : 'password changes unlocked';
  }
  if (cmd === 'fs_list') {
    return `${data.dirs?.length ?? 0} dirs, ${data.files?.length ?? 0} files`;
  }
  if (data.result) return String(data.result);
  return 'ok';
}

async function handleCommandSideEffects({ deviceId, actor, cmd, args, data }) {
  const loc = locationFromResult(cmd, data);
  if (loc) {
    const saved = await locationsRepo.recordLocation(deviceId, loc);
    const dev = await devicesRepo.findById(deviceId);
    if (saved && dev) {
      registry.broadcastToWatchers(dev.admin_id, {
        t: 'device_location',
        deviceId,
        location: saved,
      });
    }
  } else if (cmd === 'set_password_rules' && data) {
    const existing = await policiesRepo.getByDevice(deviceId);
    await policiesRepo.upsertPolicy(deviceId, {
      minLength: args?.minLength != null ? Number(args.minLength) : null,
      pinOnly: Boolean(args?.pinOnly),
      quality: String(args?.quality || (args?.pinOnly ? 'numeric' : 'alphanumeric')),
      passwordLocked: Boolean(existing?.passwordLocked),
      updatedByUserId: actor?.id || null,
    });
  } else if (cmd === 'lock_password_changes' && data) {
    await policiesRepo.upsertPolicy(deviceId, {
      minLength: args?.minLength != null ? Number(args.minLength) : null,
      pinOnly: Boolean(args?.pinOnly),
      quality: data.passwordChangesLocked ? 'managed' : String(args?.quality || (args?.pinOnly ? 'numeric' : 'alphanumeric')),
      passwordLocked: Boolean(data.passwordChangesLocked),
      updatedByUserId: actor?.id || null,
    });
  } else if (cmd === 'unlock_password_changes' && data) {
    const existing = await policiesRepo.getByDevice(deviceId);
    await policiesRepo.upsertPolicy(deviceId, {
      minLength: existing?.minLength ?? null,
      pinOnly: Boolean(existing?.pinOnly),
      quality: data.passwordChangesLocked ? 'managed' : 'unrestricted',
      passwordLocked: Boolean(data.passwordChangesLocked),
      updatedByUserId: actor?.id || null,
    });
  } else if (cmd === 'admin_status' && data) {
    await devicesRepo.updateStatus(deviceId, { grants: data });
  } else if (cmd === 'system' || cmd === 'systemInfo') {
    await devicesRepo.updateSystem(deviceId, data);
  } else if (cmd === 'app_inventory' && data && Array.isArray(data.apps)) {
    await deviceAppsRepo.upsertInventory(deviceId, data.apps);
  }
}

async function sendRawCommand({ deviceId, actor, cmd: rawCmd, args: rawArgs = {}, confirmPassword = null, timeoutMs = 30000, apiKeyId = null, deploymentTargetId = null, onCommandSent = null }) {
  const { cmd, args } = resolveCmd(rawCmd, rawArgs);
  const dev = await devicesRepo.findById(deviceId);
  if (!dev) {
    throw Object.assign(new Error('device not found'), { statusCode: 404 });
  }

  // API keys can never run destructive/policy commands — defense in depth:
  // the HTTP route checks first, this guarantees it at the dispatcher.
  if (apiKeyId && isBlockedForApiKey(cmd)) {
    throw Object.assign(new Error(`${cmd} is blocked for API keys`), { statusCode: 403 });
  }

  if (DESTRUCTIVE_PASSWORD_CMDS.has(cmd)) {
    if (!confirmPassword || !verifyPassword(String(confirmPassword), actor.password_hash)) {
      throw Object.assign(new Error('admin password confirmation is required for wipe_data'), { statusCode: 403 });
    }
  }

  const deviceWs = registry.getLiveDeviceSocket(deviceId);
  if (!deviceWs) {
    throw Object.assign(new Error('device is offline'), { statusCode: 503 });
  }

  const id = registry.nextId();
  const logId = await commandsRepo.createLog({
    deviceId,
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    actorType: apiKeyId ? 'api_key' : 'jwt',
    apiKeyId: apiKeyId || null,
    cmd,
    args,
  });

  return new Promise((resolve, reject) => {
    const entry = {
      resolve,
      reject,
      timer: null,
      logId,
      deviceId,
      adminId: dev.admin_id,
      actor,
      cmd,
      args,
      adminWs: null,
      clientCmdId: null,
      deploymentTargetId,
      // fs_chunk_bin over HTTP: binary chunks are accumulated in
      // fileParts and resolved as legacy {b64} on the final frame.
      fileParts: cmd === 'fs_chunk_bin' ? [] : null,
      fileBytes: 0,
    };
    const fireTimeout = () => {
      pendingCommands.delete(id);
      (async () => {
        try {
          await commandsRepo.finishLog(logId, { ok: false, error: `${cmd} timed out` });
          if (deploymentTargetId) {
            const target = await deploymentsRepo.findTargetRaw(deploymentTargetId);
            if (target) {
              await deploymentsRepo.finishTarget(deploymentTargetId, 'failed', 'Timed out waiting for the device', `${cmd} timed out`);
              await deploymentsRepo.refreshDeploymentStatus(target.deployment_id);
            }
          }
        } catch (err) {
          console.error('[dispatcher] timeout bookkeeping failed:', err.message);
        }
        reject(Object.assign(new Error(`${cmd} timed out`), { statusCode: 504 }));
      })();
    };
    // For streamed binary commands the timer is an idle timeout: renewed
    // on every chunk so a long transfer only fails when it stalls.
    entry.renewTimer = () => {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(fireTimeout, timeoutMs);
    };
    entry.timer = setTimeout(fireTimeout, timeoutMs);

    pendingCommands.set(id, entry);

    registry.sendWs(deviceWs, { t: 'cmd', id, cmd, args });
    if (onCommandSent) {
      try { onCommandSent(id); } catch { /* bookkeeping only */ }
    }
  });
}

async function dispatchFromAdminWs({ ws, user, msg }) {
  const deviceId = msg.deviceId;
  const clientCmdId = msg.id ?? 0;
  if (!deviceId || typeof msg.cmd !== 'string') {
    registry.sendWs(ws, { t: 'res', id: clientCmdId, deviceId, cmd: msg.cmd, ok: false, err: 'deviceId and cmd required' });
    return;
  }

  const dev = await devicesRepo.findById(deviceId);
  if (!dev || (user.role !== 'top_admin' && dev.admin_id !== user.id)) {
    registry.sendWs(ws, { t: 'res', id: clientCmdId, deviceId, cmd: msg.cmd, ok: false, err: 'forbidden or device not found' });
    return;
  }

  const rawArgs = msg.args && typeof msg.args === 'object' ? msg.args : {};
  const { cmd, args } = resolveCmd(msg.cmd, rawArgs);

  if (DESTRUCTIVE_PASSWORD_CMDS.has(cmd)) {
    if (!msg.confirmPassword || !verifyPassword(String(msg.confirmPassword), user.password_hash)) {
      registry.sendWs(ws, { t: 'res', id: clientCmdId, deviceId, cmd, ok: false, err: 'admin password confirmation required for wipe_data' });
      return;
    }
  }

  const deviceWs = registry.getLiveDeviceSocket(deviceId);
  if (!deviceWs) {
    registry.sendWs(ws, { t: 'res', id: clientCmdId, deviceId, cmd, ok: false, err: 'device is offline' });
    return;
  }

  const id = registry.nextId();
  const logId = await commandsRepo.createLog({
    deviceId,
    actorUserId: user.id,
    actorEmail: user.email,
    actorRole: user.role,
    cmd,
    args,
  });

  // fs_chunk_bin streams many binary frames for one command: its timer is
  // an idle timeout (renewed per chunk) using the caller's timeoutMs.
  // Legacy commands keep the fixed 60s request/response budget.
  const timeoutMs = cmd === 'fs_chunk_bin'
    ? Math.min(120000, Math.max(2000, Number(msg.timeoutMs) || 30000))
    : 60000;
  const entry = {
    resolve: null,
    reject: null,
    timer: null,
    logId,
    deviceId,
    adminId: dev.admin_id,
    actor: user,
    cmd,
    args,
    adminWs: ws,
    clientCmdId,
    fileParts: null,
    fileBytes: 0,
  };
  const fireTimeout = () => {
    pendingCommands.delete(id);
    commandsRepo.finishLog(logId, { ok: false, error: `${cmd} timed out` })
      .catch((err) => console.error('[dispatcher] timeout bookkeeping failed:', err.message));
    registry.sendWs(ws, { t: 'res', id: clientCmdId, deviceId, cmd, ok: false, err: `${cmd} timed out` });
  };
  entry.renewTimer = () => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(fireTimeout, timeoutMs);
  };
  entry.timer = setTimeout(fireTimeout, timeoutMs);

  pendingCommands.set(id, entry);

  registry.sendWs(deviceWs, { t: 'cmd', id, cmd, args });
}

const APP_STATUS_VALUES = new Set([
  'pending', 'downloading', 'verifying', 'installing',
  'awaiting_user_confirmation', 'uninstalling',
]);

async function handleAppStatus(deviceId, msg) {
  const status = typeof msg.status === 'string' ? msg.status : '';
  if (!APP_STATUS_VALUES.has(status)) return;
  const entry = Number.isInteger(msg.id) ? pendingCommands.get(msg.id) : null;
  const targetId = entry?.deploymentTargetId
    || (await deploymentsRepo.findTargetByCommand(deviceId, msg.id))?.id
    || null;
  if (!targetId) return;
  const target = await deploymentsRepo.findTargetRaw(targetId);
  if (!target || ['cancelled', 'installed', 'uninstalled', 'failed'].includes(target.status)) return;
  await deploymentsRepo.updateTargetProgress(targetId, {
    status,
    message: typeof msg.message === 'string' ? msg.message : '',
    progress: Number.isFinite(Number(msg.progress)) && msg.progress != null ? Number(msg.progress) : null,
  });
  await deploymentsRepo.refreshDeploymentStatus(target.deployment_id);
}

async function handleDeviceResult(deviceId, msg) {
  const entry = pendingCommands.get(msg.id);
  const ok = Boolean(msg.ok);

  if (entry && entry.deviceId === deviceId) {
    pendingCommands.delete(msg.id);
    clearTimeout(entry.timer);

    if (ok) {
      await handleCommandSideEffects({
        deviceId,
        actor: entry.actor,
        cmd: entry.cmd,
        args: entry.args,
        data: msg.data,
      });
    }

    if (entry.deploymentTargetId) {
      const target = await deploymentsRepo.findTargetRaw(entry.deploymentTargetId);
      if (target) {
        let status = 'failed';
        let message = '';
        if (ok && entry.cmd === 'app_install') {
          status = 'installed';
          message = msg.data?.result === 'already_up_to_date' ? 'Already up to date' : 'Installed';
        } else if (ok && entry.cmd === 'app_uninstall') {
          status = 'uninstalled';
          message = msg.data?.result === 'already_removed' ? 'Package was not installed' : 'Uninstalled';
        }
        await deploymentsRepo.finishTarget(
          entry.deploymentTargetId,
          status,
          message,
          ok ? null : String(msg.err || 'command failed'),
        );
        await deploymentsRepo.refreshDeploymentStatus(target.deployment_id);
      }
    }

    await commandsRepo.finishLog(entry.logId, {
      ok,
      resultSummary: ok ? summarizeResult(entry.cmd, msg.data) : null,
      error: ok ? null : String(msg.err || 'command failed'),
    });

    registry.pushLog('cmd', `${entry.cmd} ${ok ? 'ok' : `failed: ${msg.err}`}`, {
      deviceId,
      adminId: entry.adminId,
    });

    if (entry.adminWs) {
      registry.sendWs(entry.adminWs, {
        t: 'res',
        id: entry.clientCmdId,
        deviceId,
        cmd: entry.cmd,
        ok,
        data: msg.data,
        err: msg.err,
      });
    } else if (entry.resolve) {
      if (ok) entry.resolve(msg.data);
      else entry.reject(Object.assign(new Error(msg.err || 'command failed'), { statusCode: 400 }));
    }
    return;
  }

  // Unsolicited result — broadcast to watching admins
  const dev = await devicesRepo.findById(deviceId);
  if (dev) {
    registry.broadcastToWatchers(dev.admin_id, {
      t: 'res',
      id: msg.id,
      deviceId,
      cmd: msg.cmd,
      ok,
      data: msg.data,
      err: msg.err,
    });
  }
}

// Binary file-stream chunks from the device (kind=4 frames, see gateway).
// header: { id (backend cmd id), cmd, offset, total, size, final }
// payload: raw file bytes for this chunk.
//
// WS-admin callers (web console, CLI) receive the frame forwarded verbatim
// except the header id is rewritten to their clientCmdId; the final frame
// completes the pending entry. HTTP callers (resolve-based) cannot receive
// a stream, so chunks are accumulated and resolved as legacy {b64} at the
// final frame — bounded to avoid unbounded memory on a bogus total.
const MAX_ACCUMULATED_FILE_BYTES = 512 * 1024 * 1024;

function handleDeviceBinaryChunk(deviceId, header, payload) {
  const entry = pendingCommands.get(header.id);
  if (!entry || entry.deviceId !== deviceId) return;
  entry.renewTimer?.();

  let forwardFrame = null;
  if (entry.adminWs) {
    const fwdHeader = { ...header, id: entry.clientCmdId };
    const hj = Buffer.from(JSON.stringify(fwdHeader), 'utf8');
    forwardFrame = Buffer.alloc(3 + hj.length + payload.length);
    forwardFrame[0] = 4;
    forwardFrame.writeUInt16BE(hj.length, 1);
    hj.copy(forwardFrame, 3);
    payload.copy(forwardFrame, 3 + hj.length);
    registry.sendWsBinary(entry.adminWs, forwardFrame);
  } else if (entry.resolve) {
    entry.fileBytes += payload.length;
    if (entry.fileBytes > MAX_ACCUMULATED_FILE_BYTES) {
      pendingCommands.delete(header.id);
      clearTimeout(entry.timer);
      commandsRepo.finishLog(entry.logId, { ok: false, error: 'fs_chunk_bin file too large to buffer' })
        .catch((err) => console.error('[dispatcher] finishLog failed:', err.message));
      entry.reject(Object.assign(new Error('fs_chunk_bin file too large to buffer'), { statusCode: 413 }));
      return;
    }
    entry.fileParts.push(Buffer.from(payload));
  }

  if (!header.final) return;
  pendingCommands.delete(header.id);
  clearTimeout(entry.timer);
  commandsRepo.finishLog(entry.logId, {
    ok: true,
    resultSummary: `${Number(header.total) || 0} bytes streamed`,
    error: null,
  }).catch((err) => console.error('[dispatcher] finishLog failed:', err.message));
  registry.pushLog('cmd', `${entry.cmd} ok`, { deviceId, adminId: entry.adminId });

  if (entry.resolve) {
    const size = entry.fileBytes;
    const b64 = Buffer.concat(entry.fileParts, size).toString('base64');
    entry.fileParts = null;
    entry.resolve({
      total: Number(header.total) || size,
      offset: Number(entry.args?.start) || 0,
      size,
      b64,
    });
  }
}

module.exports = {
  sendRawCommand,
  dispatchFromAdminWs,
  handleDeviceResult,
  handleDeviceBinaryChunk,
  handleAppStatus,
  resolveCmd,
  isBlockedForApiKey,
  API_KEY_BLOCKED_CMDS,
};
