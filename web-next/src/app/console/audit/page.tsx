'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';

export default function AuditPage() {
  const { isTopAdmin } = useConsole();
  const [entries, setEntries] = useState<any[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isTopAdmin) return;
    setLoading(true);
    setError('');
    try {
      const res: any = await api('/api/top-admin/audit?limit=200');
      setEntries(res.audit || res.entries || []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [isTopAdmin]);

  useEffect(() => { void load(); }, [load]);

  if (!isTopAdmin) {
    return (
      <div>
        <h1 className="page-title">Audit Log</h1>
        <p className="page-sub">The global audit trail is a Top Admin function.</p>
        <div className="card">
          <p className="small dim">
            Per-device command history is available under each device&apos;s Activity tab.
          </p>
          <Link href="/console/devices"><button className="ghost">Go to Devices</button></Link>
        </div>
      </div>
    );
  }

  const q = filter.trim().toLowerCase();
  const visible = q
    ? entries.filter((e) => [e.cmd, e.actorEmail, e.resultSummary, e.error, e.deviceAlias, e.deviceModel]
        .filter(Boolean).join(' ').toLowerCase().includes(q))
    : entries;

  return (
    <div>
      <h1 className="page-title">Global Audit Log</h1>
      <p className="page-sub">Every recorded command across all administrators and devices on this server.</p>
      <div className="toolbar">
        <input
          type="text" placeholder="Filter by command, admin, device, result…"
          value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter audit log"
          style={{ maxWidth: 380 }}
        />
        <button className="ghost" disabled={loading} onClick={() => void load()}>{loading ? 'Loading…' : 'Refresh'}</button>
        <span className="small dim">{visible.length} entries</span>
      </div>
      {error ? <p className="small" style={{ color: 'var(--err)' }}>{error}</p> : null}
      <div className="log">
        {!visible.length ? (
          <div className="log-entry dim">{loading ? 'Loading…' : 'No audit entries.'}</div>
        ) : visible.map((e: any, i: number) => (
          <div key={i} className={`log-entry${e.ok === false ? ' error' : ''}`}>
            <span className="log-time">{e.createdAt ? new Date(e.createdAt).toLocaleString() : ''}</span>
            <span className="log-cmd">{e.cmd}</span>
            <span className="log-detail">
              {e.ok === false ? (e.error || 'failed') : (e.resultSummary || 'ok')}
              {' · '}{e.actorEmail || 'system'}
              {e.deviceAlias || e.deviceModel ? ` → ${e.deviceAlias || e.deviceModel}` : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
