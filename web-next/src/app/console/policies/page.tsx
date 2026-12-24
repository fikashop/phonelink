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
  { key: 'deviceOwner', label: 'Device Owner Enrolled', description: 'Phone is managed as Device Owner (full policy control, protected from uninstall).', grantKey: 'deviceOwner' },
  { key: 'admin', label: 'Device Admin Active', description: 'Device Admin is enabled for lock/wipe/password policies.', grantKey: 'admin' },
  { key: 'accessibility', label: 'Accessibility Service On', description: 'Remote control (tap/swipe/type/mirror gestures) requires the Accessibility service.', grantKey: 'accessibility' },
  { key: 'storage', label: 'File Access Granted', description: 'All-files access for the file explorer and uploads.', grantKey: 'storage' },
  { key: 'location', label: 'Location Permission', description: 'Location permission granted so fixes can be collected.', grantKey: 'location' },
];

const PRESETS: {
  name: string;
  description: string;
  steps: { cmd: string; args: Record<string, any>; label: string }[];
}[] = [
  {
    name: 'Standard Managed',
    description: 'Baseline lock-screen rules: minimum 6-digit PIN/password, PIN-only.',
    steps: [
      { cmd: 'password_rules', args: { minLength: 6, pinOnly: true }, label: 'password rules (min 6, PIN-only)' },
    ],
  },
  {
    name: 'Lockdown',
    description: 'Standard rules + Device Owner restrictions + block app installs/uninstalls. Reversible from the device Security tab.',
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
      <p className="small dim">{preset.description}</p>
      <p className="small dim">Steps: {preset.steps.map((s) => s.label).join(' → ')}</p>
      <div className="field">
        <label htmlFor={`preset-device-${preset.name}`}>Target Device</label>
        <select id={`preset-device-${preset.name}`} value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
          <option value="">First online device…</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>{deviceName(d)}{d.isOnline ? ' · online' : ' · offline'}</option>
          ))}
        </select>
      </div>
      <button className="primary" disabled={busy} onClick={apply}>{busy ? 'Applying…' : 'Apply Preset'}</button>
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
      <p className="page-sub">Central security posture for your fleet: compliance rules computed from reported device grants, plus reusable policy presets you assign per device.</p>

      <div className="cards" style={{ marginBottom: 14 }}>
        {ruleStats.map(({ rule, passing, failing, unknown }) => (
          <div className="card" key={rule.key}>
            <h3>{rule.label}</h3>
            <p className="small dim">{rule.description}</p>
            <div className="stat-grid" style={{ marginTop: 10 }}>
              <div className="stat"><span className="stat-value online">{passing.length}</span><span className="stat-label">Compliant</span></div>
              <div className="stat"><span className="stat-value">{failing.length}</span><span className="stat-label">Non-Compliant</span></div>
              <div className="stat"><span className="stat-value">{unknown.length}</span><span className="stat-label">Unknown</span></div>
            </div>
            {failing.length ? (
              <p className="small" style={{ marginTop: 10 }}>
                Failing:{' '}
                {failing.map((d) => (
                  <span key={d.id}><Link href={`/console/devices/${d.id}/security`}>{deviceName(d)}</Link>{' '}</span>
                ))}
              </p>
            ) : null}
          </div>
        ))}
      </div>

      <h2 style={{ fontSize: 17, margin: '22px 0 6px' }}>Policy Presets</h2>
      <p className="small dim" style={{ marginBottom: 12 }}>
        Presets in this release are console-side bundles of existing device commands, applied per device.
        Server-persisted profile objects and group assignment are a Phase 2 backend item; per-device
        controls remain available under each device&apos;s Security &amp; Policies tab.
      </p>
      <div className="cards">
        {PRESETS.map((p) => <PresetApplier key={p.name} preset={p} />)}
      </div>
    </div>
  );
}
