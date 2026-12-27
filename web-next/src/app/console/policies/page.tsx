'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useConsole } from '@/lib/console';
import { deviceName } from '@/lib/format';

interface Rule {
  key: string;
  label: string;
  description: string;
  grantKey: string;
}

const RULES: Rule[] = [
  { key: 'deviceOwner', label: 'Device Owner Enrolled', description: 'Managed as Device Owner — full policy control, protected from uninstall.', grantKey: 'deviceOwner' },
  { key: 'admin', label: 'Device Admin Active', description: 'Enabled for lock, wipe, and password policies.', grantKey: 'admin' },
  { key: 'accessibility', label: 'Accessibility Service On', description: 'Required for remote tap, swipe, typing, and mirror gestures.', grantKey: 'accessibility' },
  { key: 'storage', label: 'File Access Granted', description: 'All-files access for the file explorer and uploads.', grantKey: 'storage' },
  { key: 'location', label: 'Location Permission', description: 'Granted so location fixes can be collected.', grantKey: 'location' },
];

const PRESETS: {
  name: string;
  description: string;
  steps: { cmd: string; args: Record<string, any>; label: string }[];
}[] = [
  {
    name: 'Standard Managed',
    description: 'Lock-screen baseline: minimum 6-digit PIN, PIN-only.',
    steps: [
      { cmd: 'password_rules', args: { minLength: 6, pinOnly: true }, label: 'password rules (min 6, PIN-only)' },
    ],
  },
  {
    name: 'Lockdown',
    description: 'Standard rules plus Device Owner restrictions and install/uninstall blocks. Reversible per device.',
    steps: [
      { cmd: 'password_rules', args: { minLength: 6, pinOnly: true }, label: 'password rules (min 6, PIN-only)' },
      { cmd: 'dpc_apply_restrictions', args: {}, label: 'apply restrictions' },
      { cmd: 'dpc_set_install_blocked', args: { blocked: true }, label: 'block installs' },
      { cmd: 'dpc_set_uninstall_blocked', args: { blocked: true }, label: 'block uninstalls' },
    ],
  },
];

function PresetApplier({ preset }: { preset: (typeof PRESETS)[number] }) {
  const { devices, sendCommand, toast } = useConsole();
  const [deviceId, setDeviceId] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    const target = deviceId || devices.find((d) => d.isOnline)?.id || '';
    if (!target) { toast('Select a device first', 'error'); return; }
    if (!window.confirm(`Apply preset "${preset.name}" to the selected device?`)) return;
    setBusy(true);
    const done: string[] = [];
    try {
      for (const step of preset.steps) {
        await sendCommand(target, step.cmd, step.args, { timeoutMs: 60000 });
        done.push(step.label);
      }
      toast(`Preset applied: ${done.join(', ')}`, 'ok');
    } catch (e: any) {
      toast(`Preset partially applied (${done.join(', ') || 'none'}): ${e.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>{preset.name}</h3>
      <p className="small dim hint">{preset.description}</p>
      <p className="small dim hint">Applies: {preset.steps.map((s) => s.label).join(' → ')}</p>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor={`preset-device-${preset.name}`}>Apply to</label>
        <select id={`preset-device-${preset.name}`} value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
          <option value="">First online device</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>{deviceName(d)}{d.isOnline ? ' · online' : ' · offline'}</option>
          ))}
        </select>
      </div>
      <button className="primary" disabled={busy} onClick={apply}>{busy ? 'Applying…' : 'Apply preset'}</button>
    </div>
  );
}

export default function PoliciesPage() {
  const { devices } = useConsole();

  const ruleStats = useMemo(() => RULES.map((rule) => {
    const measured = devices.filter((d) => d.grants && rule.grantKey in d.grants);
    const passing = measured.filter((d) => Boolean(d.grants![rule.grantKey]));
    const failing = measured.filter((d) => !d.grants![rule.grantKey]);
    const unknown = devices.filter((d) => !(d.grants && rule.grantKey in d.grants));
    return { rule, passing, failing, unknown };
  }), [devices]);

  return (
    <div>
      <h1 className="page-title">Policies &amp; Compliance</h1>
      <p className="page-sub">Fleet security posture at a glance — live compliance from device-reported grants, plus one-click policy presets.</p>

      <div className="table-wrap" style={{ marginBottom: 14 }}>
        <table style={{ minWidth: 620 }}>
          <thead>
            <tr>
              <th style={{ whiteSpace: 'nowrap' }}>Control</th>
              <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Compliant</th>
              <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Non-compliant</th>
              <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Unknown</th>
              <th style={{ whiteSpace: 'nowrap' }}>Review</th>
            </tr>
          </thead>
          <tbody>
            {ruleStats.map(({ rule, passing, failing, unknown }) => (
              <tr key={rule.key}>
                <td>
                  <strong>{rule.label}</strong>
                  <div className="small dim">{rule.description}</div>
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <span style={{ color: passing.length ? 'var(--ok)' : 'var(--dim)', fontWeight: 700 }}>{passing.length}</span>
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <span style={{ color: failing.length ? 'var(--err)' : 'var(--dim)', fontWeight: 700 }}>{failing.length}</span>
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <span style={{ color: unknown.length ? 'var(--warn)' : 'var(--dim)', fontWeight: 700 }}>{unknown.length}</span>
                </td>
                <td>
                  {failing.length ? (
                    <span className="small">
                      {failing.map((d, i) => (
                        <span key={d.id}>{i > 0 ? ' · ' : ''}<Link href={`/console/devices/${d.id}/security`}>{deviceName(d)}</Link></span>
                      ))}
                    </span>
                  ) : (
                    <span className="dim">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 style={{ fontSize: 17, margin: '22px 0 6px' }}>Policy presets</h2>
      <p className="small dim hint" style={{ marginBottom: 12 }}>
        One-click bundles of existing device commands, applied to a single phone.
        Fine-grained controls live on each device&apos;s Security &amp; Policies tab.
      </p>
      <div className="cards">
        {PRESETS.map((p) => <PresetApplier key={p.name} preset={p} />)}
      </div>
    </div>
  );
}
