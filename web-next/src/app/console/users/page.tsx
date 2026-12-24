'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { Spinner } from '@/components/ui';

export default function UsersPage() {
  const { isTopAdmin, ready, toast } = useConsole();
  const [admins, setAdmins] = useState<any[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!isTopAdmin) return;
    try {
      const res: any = await api('/api/top-admin/users');
      setAdmins(res.users || []);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, [isTopAdmin]);

  useEffect(() => { void load(); }, [load]);

  if (!ready) return <Spinner />;
  if (!isTopAdmin) {
    return (
      <div>
        <h1 className="page-title">Administrators</h1>
        <p className="page-sub">Administrator account management is a Top Admin function.</p>
      </div>
    );
  }

  const toggleActive = async (a: any) => {
    const nextActive = a.isActive === false;
    try {
      await api(`/api/top-admin/users/${encodeURIComponent(a.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });
      toast(nextActive ? 'Admin activated' : 'Admin suspended', 'ok');
      void load();
    } catch (e: any) {
      toast(`Update failed: ${e.message}`, 'error');
    }
  };

  return (
    <div>
      <h1 className="page-title">Administrator Accounts</h1>
      <p className="page-sub">Registered administrators and the devices they own. Suspended admins cannot sign in.</p>
      {error ? <p className="small" style={{ color: 'var(--err)' }}>{error}</p> : null}
      {admins == null ? <Spinner label="Loading administrators…" /> : (
        <div className="cards">
          {admins.map((a) => (
            <div className="card" key={a.id}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>{a.email}</strong>
                <span>
                  {a.isTopAdmin ? <span className="badge top">Top Admin</span> : null}{' '}
                  {a.isActive === false ? <span className="badge off">Suspended</span> : <span className="badge ok">Active</span>}
                </span>
              </div>
              <p className="small dim" style={{ margin: '8px 0 12px' }}>
                Created: {a.createdAt ? fmtDate(a.createdAt) : '--'} · Devices: {a.deviceCount ?? 0}
              </p>
              {!a.isTopAdmin ? (
                <button className="ghost" onClick={() => void toggleActive(a)}>
                  {a.isActive === false ? 'Activate' : 'Suspend'}
                </button>
              ) : null}
            </div>
          ))}
          {!admins.length ? <p className="small dim">No administrator accounts.</p> : null}
        </div>
      )}
    </div>
  );
}
