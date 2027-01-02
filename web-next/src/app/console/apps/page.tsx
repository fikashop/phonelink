'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useConsole } from '@/lib/console';
import { api, apiBase, apiOrigin, getToken } from '@/lib/api';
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
  ownerEmail: string | null;
  visibility: string;
  latestVersion: AppVersion | null;
  versionCount: number;
  createdAt: number;
  updatedAt: number;
}

export default function AppsPage() {
  const { devices, isTopAdmin } = useConsole();
  const [info, setInfo] = useState<any>(null);

  // ── App repository ────────────────────────────────────────────────────
  const [apps, setApps] = useState<AppEntry[]>([]);
  const [storageInfo, setStorageInfo] = useState<{ usedBytes: number; quotaBytes: number } | null>(null);
  const [libLoading, setLibLoading] = useState(true);
  const [libError, setLibError] = useState('');
  const [expanded, setExpanded] = useState<Record<string, { loading: boolean; error: string; versions: AppVersion[] }>>({});
  const [downloadingId, setDownloadingId] = useState('');

  const loadApps = useCallback(async () => {
    try {
      const res: any = await api('/api/apps');
      setApps(Array.isArray(res.apps) ? res.apps : []);
      if (res.storage) setStorageInfo(res.storage);
      setLibError('');
    } catch (e: any) {
      setLibError(e?.message || 'Could not load the application library.');
    } finally {
      setLibLoading(false);
    }
  }, []);

  useEffect(() => {
    api('/api/info').then(setInfo).catch(() => {});
    loadApps();
  }, [loadApps]);

  async function toggleVersions(app: AppEntry) {
    if (expanded[app.id]) {
      setExpanded((prev) => {
        const next = { ...prev };
        delete next[app.id];
        return next;
      });
      return;
    }
    setExpanded((prev) => ({ ...prev, [app.id]: { loading: true, error: '', versions: [] } }));
    try {
      const res: any = await api(`/api/apps/${encodeURIComponent(app.id)}/versions`);
      setExpanded((prev) => ({
        ...prev,
        [app.id]: { loading: false, error: '', versions: Array.isArray(res.versions) ? res.versions : [] },
      }));
    } catch (e: any) {
      setExpanded((prev) => ({
        ...prev,
        [app.id]: { loading: false, error: e?.message || 'Could not load versions.', versions: [] },
      }));
    }
  }

  async function downloadVersion(app: AppEntry, version: AppVersion) {
    setDownloadingId(version.id);
    try {
      const res = await fetch(`${apiBase()}/api/app-versions/${encodeURIComponent(version.id)}/download`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) {
        const data: any = await res.json().catch(() => ({}));
        throw new Error(data.error || `Download failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${app.packageName}-${version.versionName || version.versionCode}.apk`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e: any) {
      setLibError(e?.message || 'Download failed.');
    } finally {
      setDownloadingId('');
    }
  }

  return (
    <div>
      <h1 className="page-title">Apps &amp; Packages</h1>
      <p className="page-sub">Client application distribution for your fleet.</p>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>App Library</h3>
        <p className="small dim" style={{ marginTop: 4 }}>
          Your application library on this server — versions are immutable, and uploading a
          new versionCode never overwrites an earlier APK.
        </p>
        {storageInfo ? (
          <p className="small dim">
            Repository storage: {formatBytes(storageInfo.usedBytes)}
            {storageInfo.quotaBytes ? ` of ${formatBytes(storageInfo.quotaBytes)}` : ''} used.
          </p>
        ) : null}
        {libError ? <p className="small" style={{ color: 'var(--err)' }}>{libError}</p> : null}
        {libLoading ? (
          <p className="small dim">Loading application library…</p>
        ) : !apps.length ? (
          <p className="small dim">
            No applications in your library yet. Use the{' '}
            <Link href="/console/apk-hangar">APK Hangar</Link> to add the first APK.
          </p>
        ) : (
          <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Application</th>{isTopAdmin ? <th>Owner</th> : null}<th>Latest version</th><th>Versions</th><th>Size</th><th>Updated</th><th /></tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <React.Fragment key={app.id}>
                  <tr>
                    <td>
                      <strong>{app.name}</strong>
                      <div className="small dim">{app.packageName}</div>
                      {app.visibility === 'platform' ? (
                        <span style={{ display: 'inline-block', marginTop: 4, padding: '1px 8px', borderRadius: 999, fontSize: 10, fontWeight: 700, background: 'rgba(61,139,255,.18)', color: '#3d8bff' }}>
                          Platform
                        </span>
                      ) : app.visibility === 'shared' ? (
                        <span style={{ display: 'inline-block', marginTop: 4, padding: '1px 8px', borderRadius: 999, fontSize: 10, fontWeight: 700, background: 'rgba(245,166,35,.16)', color: '#f5a623' }}>
                          Shared
                        </span>
                      ) : null}
                    </td>
                    {isTopAdmin ? <td className="small">{app.ownerEmail || '--'}</td> : null}
                    <td>{app.latestVersion ? `${app.latestVersion.versionName} (${app.latestVersion.versionCode})` : '--'}</td>
                    <td>{app.versionCount}</td>
                    <td>{app.latestVersion ? formatBytes(app.latestVersion.sizeBytes) : '--'}</td>
                    <td>{app.latestVersion ? fmtDate(app.latestVersion.createdAt) : fmtDate(app.updatedAt)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="ghost" type="button" onClick={() => toggleVersions(app)}>
                        {expanded[app.id] ? 'Hide versions' : 'Versions'}
                      </button>{' '}
                      <Link
                        className="ghost"
                        style={{ textDecoration: 'none' }}
                        href={`/console/deployments?appId=${encodeURIComponent(app.id)}${app.latestVersion ? `&versionId=${encodeURIComponent(app.latestVersion.id)}` : ''}&action=install`}
                      >
                        Deploy
                      </Link>
                    </td>
                  </tr>
                  {expanded[app.id] ? (
                    <tr>
                      <td colSpan={isTopAdmin ? 7 : 6}>
                        {expanded[app.id].loading ? (
                          <span className="small dim">Loading versions…</span>
                        ) : expanded[app.id].error ? (
                          <span className="small" style={{ color: 'var(--err)' }}>{expanded[app.id].error}</span>
                        ) : (
                          <div className="table-wrap">
                          <table>
                            <thead>
                              <tr><th>Version</th><th>Min SDK</th><th>Size</th><th>SHA-256</th><th>Signer</th><th>Uploaded</th><th /></tr>
                            </thead>
                            <tbody>
                              {expanded[app.id].versions.map((v) => (
                                <tr key={v.id}>
                                  <td>{v.versionName} ({v.versionCode})</td>
                                  <td>{v.minSdk ?? '--'}</td>
                                  <td>{formatBytes(v.sizeBytes)}</td>
                                  <td className="small" title={v.sha256}>{v.sha256.slice(0, 12)}…</td>
                                  <td className="small" title={v.signerSha256 || ''}>{v.signerSha256 ? `${v.signerSha256.slice(0, 12)}…` : '--'}</td>
                                  <td className="small">{fmtDate(v.createdAt)}{v.uploadedByEmail ? ` · ${v.uploadedByEmail}` : ''}</td>
                                  <td>
                                    <button
                                      className="ghost"
                                      type="button"
                                      disabled={downloadingId === v.id}
                                      onClick={() => downloadVersion(app, v)}
                                    >
                                      {downloadingId === v.id ? 'Downloading…' : 'Download'}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          </div>
                        )}
                        {expanded[app.id].versions.filter((v) => v.releaseNotes).map((v) => (
                          <p className="small dim" key={v.id} style={{ marginTop: 8 }}>
                            <strong>{v.versionName}:</strong> {v.releaseNotes}
                          </p>
                        ))}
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


      <div className="cards">
        <div className="card">
          <h3>PhoneLink Client APK</h3>
          <dl className="kv">
            <dt>Server</dt><dd>{apiOrigin()}</dd>
            <dt>Dashboard URL</dt><dd>{info?.dashboard || '--'}</dd>
            <dt>Relay version</dt><dd>{info?.version ?? '--'}</dd>
          </dl>
          <p className="small dim" style={{ marginTop: 12 }}>
            When a client build has been published on this relay, it is served from
            {' '}<code>/download/phonelink.apk</code> and used by Device Owner QR provisioning.
            If no build has been published yet, install from a locally built release APK
            (<code>mobile/android/app/build/outputs/apk/release/app-release.apk</code>) and publish
            it with <code>npm run publish-apk</code> in <code>backend/</code>.
          </p>
        </div>

        <div className="card">
          <h3>Fleet Client Versions</h3>
          {devices.length ? (
            <div className="table-wrap">
            <table>
              <thead><tr><th>Device</th><th>Client Version</th><th>Status</th></tr></thead>
              <tbody>
                {devices.map((d) => (
                  <tr key={d.id}>
                    <td><Link href={`/console/devices/${d.id}`}>{deviceName(d)}</Link></td>
                    <td>{(d as any).appVersion || '--'}</td>
                    <td className={d.isOnline ? 'online' : 'offline'}>{d.isOnline ? 'Online' : 'Offline'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : (
            <p className="small dim">No devices yet.</p>
          )}
          <p className="small dim" style={{ marginTop: 10 }}>
            Per-device installed applications are reported under Fleet → Deployments → Installed Apps.
            Required-app and blocked-app enforcement policies are not currently supported.
          </p>
        </div>
      </div>
    </div>
  );
}
