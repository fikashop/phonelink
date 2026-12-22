'use client';

import React, { use, useCallback, useEffect, useState } from 'react';
import { useConsole } from '@/lib/console';
import { api } from '@/lib/api';

interface LogItem {
  at?: number;
  cmd?: string;
  ok?: boolean | null;
  actor?: string | null;
  detail?: string;
  args?: any;
}

export default function DeviceActivityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { subscribe, toast } = useConsole();
  const [items, setItems] = useState<LogItem[]>([]);
  const [filter, setFilter] = useState('');

  const loadLogs = useCallback(async () => {
    try {
      const res: any = await api(`/api/devices/${encodeURIComponent(id)}/logs?limit=100`);
      setItems((res.logs || []).map((l: any) => ({
        at: l.createdAt,
        cmd: l.cmd,
        ok: l.ok,
        actor: l.actorEmail,
        detail: l.ok === false ? (l.error || 'failed') : (l.resultSummary || 'ok'),
        args: l.args,
      })));
    } catch (e: any) {
      toast(`Logs failed: ${e.message}`, 'error');
    }
  }, [id, toast]);

  useEffect(() => { void loadLogs(); }, [loadLogs]);

  useEffect(() => {
    const off = subscribe((msg) => {
      if (msg.t !== 'log' || !msg.entry) return;
      const entry = msg.entry;
      if (entry.deviceId && entry.deviceId !== id) return;
      setItems((prev) => [
        {
          at: entry.at || Date.now(),
          cmd: entry.type || 'log',
          ok: !/fail|error/i.test(entry.text || ''),
          detail: entry.text || '',
          actor: null,
        },
        ...prev,
      ].slice(0, 300));
    });
    return off;
  }, [id, subscribe]);

  const q = filter.trim().toLowerCase();
  const visible = q
    ? items.filter((item) => [item.cmd, item.actor, item.detail].filter(Boolean).join(' ').toLowerCase().includes(q))
    : items;

  return (
    <div>
      <div className="toolbar">
        <input
          type="text"
          placeholder="Filter by command, admin, result…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter logs"
          style={{ maxWidth: 360 }}
        />
        <button className="ghost" onClick={() => void loadLogs()}>Refresh</button>
        <button className="ghost" onClick={() => setItems([])}>Clear view</button>
      </div>
      <div className="log">
        {!visible.length ? (
          <div className="log-entry dim">{q ? 'No log entries match the filter.' : 'No command history yet.'}</div>
        ) : visible.map((item, i) => (
          <div key={i} className={`log-entry${item.ok === false ? ' error' : ''}`}>
            <span className="log-time">{item.at ? new Date(item.at).toLocaleString() : ''}</span>
            <span className="log-cmd">{item.cmd || 'event'}</span>
            <span className="log-detail">
              {item.detail || ''}
              {item.args && Object.keys(item.args).length ? ` · ${JSON.stringify(item.args)}` : ''}
              {item.actor ? ` · ${item.actor}` : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
