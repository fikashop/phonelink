'use client';

import React, { useEffect, useState } from 'react';
import { useConsole } from '@/lib/console';
import { api, apiOrigin } from '@/lib/api';

export default function SettingsPage() {
  const { user, isTopAdmin, toast } = useConsole();
  const [info, setInfo] = useState<any>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/api/info').then(setInfo).catch(() => {});
  }, []);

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
    </div>
  );
}
