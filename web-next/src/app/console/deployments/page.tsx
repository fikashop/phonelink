'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';
import { deviceName, formatBytes, fmtDate } from '@/lib/format';

interface AppVersion {
  id: string;
  appId: string;
  versionCode: number;
  versionName: string;
  minSdk: number | null;
  sha256: string;
  signerSha256: string | null;
  sizeBytes: number;
  releaseNotes: string;
  uploadedByEmail: string | null;
  createdAt: number;
}

interface AppEntry {
  id: string;
  packageName: string;
  name: string;
  latestVersion: AppVersion | null;
  versionCount: number;
  createdAt: number;
  updatedAt: number;
}

interface DeploymentTarget {
  id: string;
  deploymentId: string;
  deviceId: string;
  status: string;
  progress: number | null;
  message: string;
  error: string | null;
  commandId: number | null;
  attempts: number;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface Deployment {
  id: string;
  appId: string | null;
  appVersionId: string | null;
  packageName: string;
  action: string;
  status: string;
  scheduledAt: number | null;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  counts?: { total: number; active: number; installed: number; uninstalled: number; failed: number; cancelled: number };
  targets?: DeploymentTarget[];
}

interface InstalledApp {
  packageName: string;
  label: string;
  versionName: string;
  versionCode: number;
  system: boolean;
  enabled: boolean;
  firstInstallTime: number;
  lastUpdateTime: number;
}

const ACTIVE_STATUSES = ['pending', 'downloading', 'verifying', 'installing', 'awaiting_user_confirmation', 'uninstalling'];

function isActiveStatus(status: string): boolean {
  return ACTIVE_STATUSES.includes(status);
}

function statusStyle(status: string): React.CSSProperties {
  const base: React.CSSProperties = {
    display: 'inline-block', padding: '2px 9px', borderRadius: 999,
    fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
  };
  switch (status) {
    case 'installed':
    case 'uninstalled':
    case 'completed':
      return { ...base, background: 'rgba(52,199,89,.16)', color: '#34c759' };
    case 'failed':
      return { ...base, background: 'rgba(255,69,58,.16)', color: '#ff5247' };
    case 'cancelled':
      return { ...base, background: 'rgba(154,163,174,.18)', color: '#9aa3ae' };
    case 'completed_with_failures':
      return { ...base, background: 'rgba(245,166,35,.16)', color: '#f5a623' };
    case 'awaiting_user_confirmation':
      return { ...base, background: 'rgba(245,166,35,.16)', color: '#f5a623' };
    case 'running':
    case 'downloading':
    case 'installing':
    case 'verifying':
    case 'uninstalling':
      return { ...base, background: 'rgba(61,139,255,.18)', color: '#3d8bff' };
    default:
      return { ...base, background: 'rgba(154,163,174,.18)', color: '#9aa3ae' };
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'awaiting_user_confirmation': return 'Awaiting user confirmation';
    case 'completed_with_failures': return 'Completed with failures';
    default: return status.charAt(0).toUpperCase() + status.slice(1);
  }
}

export default function DeploymentsPage() {
  const { devices, runCommand, subscribe } = useConsole();

  // Library lookup for the wizard and Installed Apps update detection.
  const [apps, setApps] = useState<AppEntry[]>([]);
  const [libLoading, setLibLoading] = useState(true);

  const loadApps = useCallback(async () => {
    try {
      const res: any = await api('/api/apps');
      setApps(Array.isArray(res.apps) ? res.apps : []);
    } catch {
      setApps([]);
    } finally {
      setLibLoading(false);
    }
  }, []);

  useEffect(() => { loadApps(); }, [loadApps]);

  // ── Deployments ───────────────────────────────────────────────────────
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [depLoading, setDepLoading] = useState(true);
  const [depError, setDepError] = useState('');
  const [selectedDepId, setSelectedDepId] = useState('');
  const [selectedDep, setSelectedDep] = useState<Deployment | null>(null);
  const [depBusy, setDepBusy] = useState('');

  const deviceById = useCallback(
    (id: string) => devices.find((d) => d.id === id),
    [devices],
  );

  const loadDeploymentDetail = useCallback(async (id: string) => {
    try {
      const res: any = await api(`/api/deployments/${encodeURIComponent(id)}`);
      setSelectedDep(res.deployment || null);
    } catch {
      setSelectedDep(null);
    }
  }, []);

  const loadDeployments = useCallback(async () => {
    try {
      const res: any = await api('/api/deployments');
      setDeployments(Array.isArray(res.deployments) ? res.deployments : []);
      setDepError('');
    } catch (e: any) {
      setDepError(e?.message || 'Could not load deployments.');
    } finally {
      setDepLoading(false);
    }
  }, []);

  useEffect(() => { loadDeployments(); }, [loadDeployments]);

  // Live progress via admin WS app_status + polling fallback while active.
  useEffect(() => subscribe((msg: any) => {
    if (msg?.t !== 'app_status') return;
    setSelectedDep((prev) => {
      if (!prev?.targets) return prev;
      const targets = prev.targets.map((t) => (
        t.deviceId === msg.deviceId
        && (t.commandId == null || msg.id == null || t.commandId === msg.id)
          ? {
              ...t,
              status: msg.status || t.status,
              message: msg.message || t.message,
              progress: msg.progress ?? t.progress,
            }
          : t
      ));
      return { ...prev, targets };
    });
    if (['installed', 'uninstalled', 'failed'].includes(msg.status)) {
      setTimeout(() => {
        loadDeployments();
        if (selectedDepId) loadDeploymentDetail(selectedDepId);
      }, 400);
    }
  }), [subscribe, loadDeployments, loadDeploymentDetail, selectedDepId]);

  useEffect(() => {
    if (!selectedDepId) return;
    loadDeploymentDetail(selectedDepId);
    const timer = setInterval(() => {
      setSelectedDep((cur) => {
        if (cur && cur.targets?.some((t) => isActiveStatus(t.status))) {
          loadDeploymentDetail(selectedDepId);
          loadDeployments();
        }
        return cur;
      });
    }, 4000);
    return () => clearInterval(timer);
  }, [selectedDepId, loadDeploymentDetail, loadDeployments]);

  // ── Deploy wizard ─────────────────────────────────────────────────────
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wAction, setWAction] = useState<'install' | 'update' | 'uninstall'>('install');
  const [wAppId, setWAppId] = useState('');
  const [wVersionId, setWVersionId] = useState('');
  const [wVersions, setWVersions] = useState<AppVersion[]>([]);
  const [wVersionsLoading, setWVersionsLoading] = useState(false);
  const [wDeviceIds, setWDeviceIds] = useState<string[]>([]);
  const [wScheduledAt, setWScheduledAt] = useState('');
  const [wBusy, setWBusy] = useState(false);
  const [wError, setWError] = useState('');

  useEffect(() => {
    if (!wAppId || wAction === 'uninstall') {
      setWVersions([]);
      return;
    }
    let cancelled = false;
    setWVersionsLoading(true);
    api(`/api/apps/${encodeURIComponent(wAppId)}/versions`)
      .then((res: any) => {
        if (!cancelled) setWVersions(Array.isArray(res.versions) ? res.versions : []);
      })
      .catch(() => { if (!cancelled) setWVersions([]); })
      .finally(() => { if (!cancelled) setWVersionsLoading(false); });
    return () => { cancelled = true; };
  }, [wAppId, wAction]);

  function openWizard(preset?: { action?: 'install' | 'update' | 'uninstall'; appId?: string; versionId?: string; deviceId?: string }) {
    setWError('');
    setWizardOpen(true);
    if (preset?.action) setWAction(preset.action);
    if (preset?.appId) {
      setWAppId(preset.appId);
      if (preset.versionId) setWVersionId(preset.versionId);
    }
    if (preset?.deviceId) setWDeviceIds([preset.deviceId]);
  }

  // Presets arriving from the Apps library (Deploy button links): open the
  // wizard pre-filled once, then clean the query string so a refresh does
  // not reopen it.
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const appId = q.get('appId') || '';
    const versionId = q.get('versionId') || '';
    const deviceId = q.get('deviceId') || '';
    const rawAction = q.get('action') || '';
    const action = (rawAction === 'update' || rawAction === 'uninstall' ? rawAction : 'install') as 'install' | 'update' | 'uninstall';
    if (appId || versionId || deviceId || rawAction) {
      openWizard({ action, appId: appId || undefined, versionId: versionId || undefined, deviceId: deviceId || undefined });
      router.replace(pathname, { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const wSelectedDevices = devices.filter((d) => wDeviceIds.includes(d.id));
  const wNonDoCount = wSelectedDevices.filter((d) => !(d.grants as any)?.deviceOwner).length;

  async function submitDeployment(e: React.FormEvent) {
    e.preventDefault();
    setWError('');
    if (!wAppId) { setWError('Select an application.'); return; }
    if (wAction !== 'uninstall' && !wVersionId) { setWError('Select a version to deploy.'); return; }
    if (!wDeviceIds.length) { setWError('Select at least one device.'); return; }
    setWBusy(true);
    try {
      const body: any = { action: wAction, deviceIds: wDeviceIds };
      if (wScheduledAt) body.scheduledAt = new Date(wScheduledAt).toISOString();
      if (wAction === 'uninstall') body.appId = wAppId;
      else body.appVersionId = wVersionId;
      const res: any = await api('/api/deployments', { method: 'POST', body: JSON.stringify(body) });
      const dep = res.deployment as Deployment;
      setWizardOpen(false);
      setWDeviceIds([]);
      setWScheduledAt('');
      await loadDeployments();
      if (dep?.id) {
        setSelectedDepId(dep.id);
        await loadDeploymentDetail(dep.id);
      }
    } catch (err: any) {
      setWError(err?.message || 'Could not create the deployment.');
    } finally {
      setWBusy(false);
    }
  }

  async function deploymentAction(kind: 'cancel' | 'retry-failed') {
    if (!selectedDepId) return;
    setDepBusy(kind);
    setDepError('');
    try {
      const res: any = await api(`/api/deployments/${encodeURIComponent(selectedDepId)}/${kind}`, {
        method: 'POST', body: JSON.stringify({}),
      });
      if (res.deployment) setSelectedDep(res.deployment);
      await loadDeployments();
    } catch (err: any) {
      setDepError(err?.message || 'Action failed.');
    } finally {
      setDepBusy('');
    }
  }

  // ── Installed apps / updates ──────────────────────────────────────────
  const [invDeviceId, setInvDeviceId] = useState('');
  const [invApps, setInvApps] = useState<InstalledApp[]>([]);
  const [invReportedAt, setInvReportedAt] = useState<number | null>(null);
  const [invAvailable, setInvAvailable] = useState(false);
  const [invLoading, setInvLoading] = useState(false);
  const [invRefreshing, setInvRefreshing] = useState(false);
  const [invError, setInvError] = useState('');

  useEffect(() => {
    if (!invDeviceId && devices.length) setInvDeviceId(devices[0].id);
  }, [devices, invDeviceId]);

  const loadInventory = useCallback(async (deviceId: string) => {
    if (!deviceId) return;
    setInvLoading(true);
    setInvError('');
    try {
      const res: any = await api(`/api/devices/${encodeURIComponent(deviceId)}/installed-apps`);
      setInvAvailable(Boolean(res.available));
      setInvApps(Array.isArray(res.apps) ? res.apps : []);
      setInvReportedAt(res.reportedAt || null);
    } catch (e: any) {
      setInvError(e?.message || 'Could not load installed apps.');
      setInvAvailable(false);
      setInvApps([]);
      setInvReportedAt(null);
    } finally {
      setInvLoading(false);
    }
  }, []);

  useEffect(() => { loadInventory(invDeviceId); }, [invDeviceId, loadInventory]);

  async function refreshInventory() {
    if (!invDeviceId || invRefreshing) return;
    setInvRefreshing(true);
    setInvError('');
    try {
      await runCommand(invDeviceId, 'app_inventory', {}, { timeoutMs: 120000, successMessage: 'Installed apps refreshed' });
      await loadInventory(invDeviceId);
      loadApps();
    } catch {
      setInvError('Inventory refresh failed — the device may be offline.');
    } finally {
      setInvRefreshing(false);
    }
  }

  const libraryByPackage = new Map(apps.map((a) => [a.packageName, a] as const));

  return (
    <div>
      <h1 className="page-title">Deployments</h1>
      <p className="page-sub">Install, update, and uninstall library applications across your fleet.</p>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>Deployments</h3>
          <button className="primary" type="button" onClick={() => openWizard()}>New deployment</button>
        </div>
        <p className="small dim" style={{ marginTop: 6 }}>
          Install, update, or uninstall a library application on selected devices. Device Owner
          devices install silently; other devices show the system confirmation prompt to the user.
        </p>
        {depError ? <p className="small" style={{ color: 'var(--err)' }}>{depError}</p> : null}

        {wizardOpen ? (
          <form onSubmit={submitDeployment} style={{ border: '1px solid var(--border, #26303d)', borderRadius: 10, padding: 16, margin: '14px 0' }}>
            <h4 style={{ margin: '0 0 12px' }}>New deployment</h4>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
              <div className="field" style={{ flex: '0 1 180px' }}>
                <label htmlFor="dep-action">Action</label>
                <select id="dep-action" value={wAction} disabled={wBusy} onChange={(e) => { setWAction(e.target.value as any); setWVersionId(''); }}>
                  <option value="install">Install</option>
                  <option value="update">Update</option>
                  <option value="uninstall">Uninstall</option>
                </select>
              </div>
              <div className="field" style={{ flex: '1 1 240px' }}>
                <label htmlFor="dep-app">Application</label>
                <select id="dep-app" value={wAppId} disabled={wBusy || depLoading} onChange={(e) => { setWAppId(e.target.value); setWVersionId(''); }}>
                  <option value="">Select an application…</option>
                  {apps.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.packageName})</option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ flex: '0 1 220px' }}>
                <label htmlFor="dep-schedule">Schedule for later (optional)</label>
                <input
                  id="dep-schedule" type="datetime-local" value={wScheduledAt} disabled={wBusy}
                  onChange={(e) => setWScheduledAt(e.target.value)}
                />
              </div>
              {wAction !== 'uninstall' ? (
                <div className="field" style={{ flex: '1 1 220px' }}>
                  <label htmlFor="dep-version">Version</label>
                  <select id="dep-version" value={wVersionId} disabled={wBusy || wVersionsLoading || !wAppId} onChange={(e) => setWVersionId(e.target.value)}>
                    <option value="">{wVersionsLoading ? 'Loading versions…' : 'Select a version…'}</option>
                    {wVersions.map((v) => (
                      <option key={v.id} value={v.id}>{v.versionName} ({v.versionCode}) · {formatBytes(v.sizeBytes)}</option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="field" style={{ marginTop: 6 }}>
              <label>Target devices</label>
              {devices.length ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {devices.map((d) => {
                    const isDo = Boolean((d.grants as any)?.deviceOwner);
                    const checked = wDeviceIds.includes(d.id);
                    return (
                      <label key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                        <input
                          type="checkbox" checked={checked} disabled={wBusy}
                          onChange={(e) => setWDeviceIds((prev) => (
                            e.target.checked ? [...prev, d.id] : prev.filter((x) => x !== d.id)
                          ))}
                        />
                        <span>{deviceName(d)}</span>
                        <span className="small dim">{d.model || ''}{d.isOnline ? ' · online' : ' · offline'}</span>
                        <span style={statusStyle(isDo ? 'installed' : 'awaiting_user_confirmation')}>
                          {isDo ? 'Device Owner — silent install' : 'User confirmation required'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="small dim">No devices linked yet. Enroll a phone first.</p>
              )}
            </div>

            {wSelectedDevices.length ? (
              <p className="small dim">
                Deploying to {wSelectedDevices.length} device{wSelectedDevices.length === 1 ? '' : 's'}
                {wNonDoCount ? ` — ${wNonDoCount} without Device Owner will prompt the user to confirm the install.` : ' — all selected devices install silently.'}
              </p>
            ) : null}
            {wError ? <p className="small" style={{ color: 'var(--err)' }}>{wError}</p> : null}
            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
              <button className="primary" type="submit" disabled={wBusy}>
                {wBusy ? 'Creating…' : wAction === 'uninstall' ? 'Uninstall on selected devices' : 'Deploy to selected devices'}
              </button>
              <button className="ghost" type="button" disabled={wBusy} onClick={() => setWizardOpen(false)}>Cancel</button>
            </div>
          </form>
        ) : null}

        {depLoading ? (
          <p className="small dim">Loading deployments…</p>
        ) : !deployments.length ? (
          <p className="small dim">No deployments yet. Create one from the library or the button above.</p>
        ) : (
          <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Application</th><th>Action</th><th>Status</th><th>Progress</th><th>Created</th><th /></tr>
            </thead>
            <tbody>
              {deployments.map((dep) => (
                <React.Fragment key={dep.id}>
                  <tr>
                    <td>
                      <strong>{apps.find((a) => a.id === dep.appId)?.name || dep.packageName}</strong>
                      <div className="small dim">{dep.packageName}</div>
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>{dep.action}</td>
                    <td>
                      <span style={statusStyle(dep.status)}>{statusLabel(dep.status)}</span>
                      {dep.scheduledAt && dep.status === 'pending' ? (
                        <div className="small dim">Scheduled {fmtDate(dep.scheduledAt)}</div>
                      ) : null}
                    </td>
                    <td className="small">
                      {dep.counts
                        ? `${dep.counts.installed + dep.counts.uninstalled}/${dep.counts.total} done`
                        : ''}
                      {dep.counts && dep.counts.failed ? ` · ${dep.counts.failed} failed` : ''}
                      {dep.counts && dep.counts.active ? ` · ${dep.counts.active} active` : ''}
                    </td>
                    <td>{fmtDate(dep.createdAt)}</td>
                    <td>
                      <button
                        className="ghost" type="button"
                        onClick={() => setSelectedDepId((cur) => (cur === dep.id ? '' : dep.id))}
                      >
                        {selectedDepId === dep.id ? 'Hide' : 'View'}
                      </button>
                    </td>
                  </tr>
                  {selectedDepId === dep.id && selectedDep ? (
                    <tr>
                      <td colSpan={6}>
                        <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
                          <button
                            className="ghost" type="button"
                            disabled={depBusy !== '' || !selectedDep.targets?.some((t) => t.status === 'failed')}
                            onClick={() => deploymentAction('retry-failed')}
                          >
                            {depBusy === 'retry-failed' ? 'Retrying…' : 'Retry failed'}
                          </button>
                          <button
                            className="ghost" type="button"
                            disabled={depBusy !== '' || !selectedDep.targets?.some((t) => t.status === 'pending')}
                            onClick={() => deploymentAction('cancel')}
                          >
                            {depBusy === 'cancel' ? 'Cancelling…' : 'Cancel pending'}
                          </button>
                        </div>
                        <div className="table-wrap">
                        <table>
                          <thead>
                            <tr><th>Device</th><th>Status</th><th>Progress</th><th>Detail</th><th>Attempts</th></tr>
                          </thead>
                          <tbody>
                            {(selectedDep.targets || []).map((t) => {
                              const dev = deviceById(t.deviceId);
                              return (
                                <tr key={t.id}>
                                  <td>{dev ? deviceName(dev) : t.deviceId.slice(0, 8)}</td>
                                  <td><span style={statusStyle(t.status)}>{statusLabel(t.status)}</span></td>
                                  <td>
                                    {t.progress != null && isActiveStatus(t.status) ? (
                                      <span style={{ display: 'inline-block', width: 90, height: 7, borderRadius: 4, background: '#26303d', overflow: 'hidden', verticalAlign: 'middle' }}>
                                        <span style={{ display: 'block', height: '100%', width: `${t.progress}%`, background: '#3d8bff' }} />
                                      </span>
                                    ) : '—'}
                                  </td>
                                  <td className="small">
                                    {t.error
                                      ? <span style={{ color: 'var(--err)' }}>{t.error}</span>
                                      : t.message || ''}
                                  </td>
                                  <td>{t.attempts}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>Installed Apps</h3>
          <button className="primary" type="button" disabled={!invDeviceId || invRefreshing} onClick={refreshInventory}>
            {invRefreshing ? 'Refreshing…' : 'Refresh inventory'}
          </button>
        </div>
        <div className="field" style={{ marginTop: 12, maxWidth: 380 }}>
          <label htmlFor="inv-device">Device</label>
          <select id="inv-device" value={invDeviceId} onChange={(e) => setInvDeviceId(e.target.value)}>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>{deviceName(d)}{d.isOnline ? ' · online' : ' · offline'}</option>
            ))}
          </select>
        </div>
        {invError ? <p className="small" style={{ color: 'var(--err)' }}>{invError}</p> : null}
        {invLoading ? (
          <p className="small dim">Loading installed apps…</p>
        ) : !invAvailable ? (
          <p className="small dim">
            No inventory reported by this device yet. Use “Refresh inventory” to ask the device
            for its installed applications.
          </p>
        ) : (
          <>
            <p className="small dim">
              {invApps.length} applications · reported {invReportedAt ? fmtDate(invReportedAt) : '--'}
            </p>
            <div className="table-wrap">
            <table>
              <thead><tr><th>Application</th><th>Package</th><th>Version</th><th>Type</th><th>Updated</th><th /></tr></thead>
              <tbody>
                {invApps.map((a) => {
                  const lib = libraryByPackage.get(a.packageName);
                  const updateAvailable = lib?.latestVersion && a.versionCode < lib.latestVersion.versionCode
                    ? lib.latestVersion
                    : null;
                  return (
                    <tr key={a.packageName}>
                      <td>{a.label}</td>
                      <td className="small">{a.packageName}</td>
                      <td>
                        {a.versionName} ({a.versionCode})
                        {updateAvailable ? (
                          <span style={{ ...statusStyle('awaiting_user_confirmation'), marginLeft: 8 }}>
                            Update available: {updateAvailable.versionName}
                          </span>
                        ) : null}
                      </td>
                      <td>{a.system ? 'System' : 'User'}</td>
                      <td>{a.lastUpdateTime ? fmtDate(a.lastUpdateTime) : '--'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {updateAvailable ? (
                          <button
                            className="ghost" type="button"
                            onClick={() => openWizard({ action: 'update', appId: lib!.id, versionId: updateAvailable.id, deviceId: invDeviceId })}
                          >
                            Deploy update
                          </button>
                        ) : null}
                        {lib ? (
                          <button
                            className="ghost" type="button"
                            onClick={() => openWizard({ action: 'uninstall', appId: lib.id, deviceId: invDeviceId })}
                          >
                            Uninstall in library
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>

    </div>
  );
}
