'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import { useConsole } from '@/lib/console';
import { api, apiOrigin } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import type { ApiKey } from '@/lib/types';

type KeyScopeChoice = 'read' | 'command';

function scopeLabel(key: ApiKey): string {
  return key.scopes.includes('devices:command') ? 'Read + commands' : 'Read-only';
}

function statusBadge(key: ApiKey) {
  if (key.status === 'active') return <span className="badge ok">Active</span>;
  if (key.status === 'expired') return <span className="badge warn">Expired</span>;
  return <span className="badge off">Revoked</span>;
}

export default function SettingsPage() {
  const { user, isTopAdmin, toast } = useConsole();
  const [info, setInfo] = useState<any>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);

  // Developer API keys
  const [apiKeys, setApiKeys] = useState<ApiKey[] | null>(null);
  const [keysError, setKeysError] = useState('');
  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState<KeyScopeChoice>('read');
  const [keyExpiryDays, setKeyExpiryDays] = useState('90');
  const [creatingKey, setCreatingKey] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadKeys = useCallback(async () => {
    try {
      const res = await api('/api/api-keys');
      setApiKeys(res.apiKeys || []);
      setKeysError('');
    } catch (err: any) {
      setKeysError(err.message || 'Could not load API keys');
      setApiKeys([]);
    }
  }, []);

  useEffect(() => {
    api('/api/info').then(setInfo).catch(() => {});
    void loadKeys();
  }, [loadKeys]);

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) { toast('New password must be at least 6 characters', 'error'); return; }
    setBusy(true);
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      toast('Password changed', 'ok');
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: any) {
      toast(`Change failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const createKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = keyName.trim();
    if (!name) { toast('Give the key a name (e.g. inventory-system)', 'error'); return; }
    setCreatingKey(true);
    try {
      const res = await api('/api/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          name,
          scope: keyScope,
          expiresInDays: Number(keyExpiryDays) || 0,
        }),
      });
      // The plaintext secret is returned exactly once — show it now and never store it.
      setRevealedKey(res.key || null);
      setCopied(false);
      if (res.apiKey) {
        setApiKeys((prev) => [res.apiKey as ApiKey, ...(prev || []).filter((k) => k.id !== res.apiKey.id)]);
      } else {
        await loadKeys();
      }
      setKeyName('');
      toast('API key created — copy it now, it will not be shown again', 'ok');
    } catch (err: any) {
      toast(`Could not create API key: ${err.message}`, 'error');
    } finally {
      setCreatingKey(false);
    }
  };

  const copyKey = async () => {
    if (!revealedKey) return;
    try {
      await navigator.clipboard.writeText(revealedKey);
      setCopied(true);
      toast('API key copied', 'ok');
    } catch {
      toast('Copy failed — select the key and copy it manually', 'error');
    }
  };

  const revokeKey = async (key: ApiKey) => {
    if (!window.confirm(`Revoke API key "${key.name}" (plk_${key.prefix}…)?\n\nSystems using it will stop working immediately. This cannot be undone.`)) return;
    setRevokingId(key.id);
    try {
      const res = await api(`/api/api-keys/${encodeURIComponent(key.id)}`, { method: 'DELETE' });
      if (res.apiKey) {
        setApiKeys((prev) => (prev || []).map((k) => (k.id === key.id ? (res.apiKey as ApiKey) : k)));
      } else {
        await loadKeys();
      }
      toast(`API key "${key.name}" revoked`, 'ok');
    } catch (err: any) {
      toast(`Could not revoke API key: ${err.message}`, 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const base = typeof window !== 'undefined' ? apiOrigin() : '<server-url>';
  const curlExample = `curl -s -X POST "${base}/api/devices/<DEVICE_ID>/command" \\
  -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '{"cmd":"ring","timeoutMs":15000}' | jq .`;

  return (
    <div>
      <h1 className="page-title">Settings</h1>
      <p className="page-sub">Server, session and account settings for this console.</p>

      <div className="cards">
        <div className="card">
          <h3>Server</h3>
          <dl className="kv">
            <dt>This Console</dt><dd>{typeof window !== 'undefined' ? window.location.origin : '--'}</dd>
            <dt>API / Relay</dt><dd>{apiOrigin()}</dd>
            <dt>Dashboard URL</dt><dd>{info?.dashboard || '--'}</dd>
            <dt>QR Host</dt><dd>{info ? `${info.qrHost}:${info.qrPort}` : '--'}</dd>
            <dt>Relay Version</dt><dd>{info?.version ?? '--'}</dd>
            <dt>Registration Open</dt><dd>{info ? (info.allowRegistration ? 'Yes' : 'No') : '--'}</dd>
            <dt>Top Admin</dt><dd>{info?.topAdminEmail || '--'}</dd>
            <dt>Server IPs</dt><dd>{(info?.ips || []).join(', ') || '--'}</dd>
          </dl>
          <p className="small dim" style={{ marginTop: 10 }}>
            Enrollment QR codes advertise this origin, so phones must reach the server at the
            address in the URL you opened this console with.
          </p>
        </div>

        <div className="card">
          <h3>Your Session</h3>
          <dl className="kv">
            <dt>Email</dt><dd>{user?.email}</dd>
            <dt>Role</dt><dd>{isTopAdmin ? 'Top Admin' : 'Administrator'}</dd>
            <dt>Scope</dt><dd>{isTopAdmin ? 'All devices on this server' : 'Only devices linked to your account'}</dd>
          </dl>
          <h4>Change Password</h4>
          <form onSubmit={changePassword}>
            <div className="field">
              <label htmlFor="set-current">Current Password</label>
              <input id="set-current" type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="set-new">New Password</label>
              <input id="set-new" type="password" required autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </div>
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Change Password'}</button>
          </form>
        </div>

        <div className="card">
          <h3>CLI Access</h3>
          <p className="small dim">Manage the same fleet from a terminal on any machine:</p>
          <pre>{`npm install -g phonelink-cli
phonelink --host ${typeof window !== 'undefined' ? window.location.hostname : '<server-host>'} login you@example.com yourpassword
phonelink devices`}</pre>
          <p className="small dim">
            The host/port are saved with the login session, so later commands need no flag.
            When the server PC IP changes, log in once with the new `--host`.
          </p>
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <h3 style={{ marginBottom: 0 }}>Developer API Keys</h3>
          <button type="button" className="ghost" onClick={() => void loadKeys()}>Refresh</button>
        </div>
        <p className="small dim" style={{ marginTop: 8 }}>
          Let your own systems read your managed devices and run commands over the HTTP API with a
          long-lived key — no browser session needed. {isTopAdmin
            ? 'Note: keys created by the Top Admin can access every device on this server.'
            : 'Keys only ever see devices linked to your account.'}{' '}
          Command keys can run non-destructive commands (ring, lock, locate, toast…); destructive
          actions (wipe, password/PIN changes, unlock, reboot/shutdown, file read/write) stay
          limited to this dashboard and the CLI. Keys are shown once — store them in your
          system&apos;s environment/secret store, never in browser or client-side code, and use
          HTTPS in production.
        </p>

        <form onSubmit={createKey} style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ flex: '1 1 220px', marginBottom: 0 }}>
              <label htmlFor="api-key-name">Key Name</label>
              <input
                id="api-key-name"
                type="text"
                required
                maxLength={80}
                placeholder="e.g. inventory-system"
                autoComplete="off"
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
              />
            </div>
            <div className="field" style={{ flex: '1 1 200px', marginBottom: 0 }}>
              <label htmlFor="api-key-scope">Permissions</label>
              <select id="api-key-scope" value={keyScope} onChange={(e) => setKeyScope(e.target.value as KeyScopeChoice)}>
                <option value="read">Read-only (list devices, locations, logs)</option>
                <option value="command">Read + commands (non-destructive)</option>
              </select>
            </div>
            <div className="field" style={{ flex: '0 1 170px', marginBottom: 0 }}>
              <label htmlFor="api-key-expiry">Expires</label>
              <select id="api-key-expiry" value={keyExpiryDays} onChange={(e) => setKeyExpiryDays(e.target.value)}>
                <option value="30">In 30 days</option>
                <option value="90">In 90 days</option>
                <option value="365">In 365 days</option>
                <option value="0">Never</option>
              </select>
            </div>
            <button type="submit" className="primary" disabled={creatingKey || !keyName.trim()}>
              {creatingKey ? 'Generating…' : 'Generate API Key'}
            </button>
          </div>
        </form>

        {revealedKey ? (
          <div role="alert" style={{ marginTop: 14, border: '1px solid var(--warn)', borderRadius: 10, padding: '12px 14px' }}>
            <strong>Copy your new API key now</strong>
            <p className="small dim" style={{ marginTop: 4 }}>
              This is the only time it will be shown. Store it safely, then dismiss this panel.
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
              <input
                type="text"
                readOnly
                aria-label="New API key"
                value={revealedKey}
                onFocus={(e) => e.target.select()}
                style={{ flex: '1 1 320px', fontFamily: 'monospace' }}
              />
              <button type="button" onClick={() => void copyKey()}>{copied ? 'Copied' : 'Copy Key'}</button>
              <button
                type="button"
                className="ghost"
                onClick={() => { setRevealedKey(null); setCopied(false); }}
              >
                I&apos;ve stored it safely
              </button>
            </div>
          </div>
        ) : null}

        <h4 style={{ marginTop: 18 }}>Your Keys</h4>
        {keysError ? <p className="small" style={{ color: 'var(--err)' }}>{keysError}</p> : null}
        {apiKeys == null ? (
          <p className="small dim">Loading API keys…</p>
        ) : apiKeys.length ? (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>Name</th><th>Key</th><th>Permissions</th><th>Status</th>
                  <th>Created</th><th>Expires</th><th>Last Used</th><th className="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {apiKeys.map((k) => (
                  <tr key={k.id}>
                    <td><strong>{k.name}</strong></td>
                    <td className="small dim">plk_{k.prefix}…</td>
                    <td className="small">{scopeLabel(k)}</td>
                    <td>{statusBadge(k)}</td>
                    <td className="small dim">{fmtDate(k.createdAt)}</td>
                    <td className="small dim">{k.expiresAt ? fmtDate(k.expiresAt) : 'Never'}</td>
                    <td className="small dim">{k.lastUsedAt ? fmtDate(k.lastUsedAt) : 'Never'}</td>
                    <td className="actions-col">
                      {k.status === 'active' ? (
                        <button
                          type="button"
                          className="ghost icon-btn danger-text"
                          disabled={revokingId === k.id}
                          onClick={() => void revokeKey(k)}
                        >
                          {revokingId === k.id ? 'Revoking…' : 'Revoke'}
                        </button>
                      ) : (
                        <span className="small dim">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="small dim">No API keys yet. Generate one above to connect your own system.</p>
        )}

        <h4 style={{ marginTop: 18 }}>Use it from your system</h4>
        <pre>{curlExample}</pre>
        <p className="small dim">
          Set <code>BASE</code> to this server&apos;s API address ({base}) and <code>TOKEN</code> to the
          generated key in your system&apos;s environment. List devices first with{' '}
          <code>GET /api/devices</code> to get a <code>DEVICE_ID</code>; read-only keys can list/get
          devices and read locations/logs, command keys can also POST commands.
        </p>
        <p className="small" style={{ marginTop: 10 }}>
          <Link href="/docs">Open the interactive API reference <PortalIcon name="arrow-right" /></Link>
          {' · '}
          <Link href="/developers">Developer overview</Link>
        </p>
      </div>
    </div>
  );
}
