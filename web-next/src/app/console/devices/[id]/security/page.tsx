'use client';

import React, { use, useState } from 'react';
import { useConsole, useDevice } from '@/lib/console';
import { deviceName } from '@/lib/format';
import { Modal } from '@/components/ui';

const COMPLEXITY_LEVELS: { label: string; value: number }[] = [
  { label: 'None', value: 0 },
  { label: 'Low', value: 0x10000 },
  { label: 'Medium', value: 0x20000 },
  { label: 'High', value: 0x30000 },
];

export default function DeviceSecurityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const device = useDevice(id);
  const { sendCommand, runCommand, toast } = useConsole();

  const [minLength, setMinLength] = useState(6);
  const [pinOnly, setPinOnly] = useState(true);
  const [newPin, setNewPin] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const [dpcStatus, setDpcStatus] = useState<any>(null);
  const [complexity, setComplexity] = useState(0x20000);
  const [dpcMinLength, setDpcMinLength] = useState(6);
  const [provisionCmd, setProvisionCmd] = useState('');
  const [auditLogs, setAuditLogs] = useState<string[] | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeName, setWipeName] = useState('');
  const [wipePassword, setWipePassword] = useState('');

  if (!device) return null;

  const applyRules = () => runCommand(id, 'password_rules', { minLength, pinOnly });

  const setPin = async () => {
    if (newPin.length < 4) { toast('PIN must be at least 4 characters', 'error'); return; }
    const data = await runCommand(id, 'set_pin', { pin: newPin });
    if (data) setNewPin('');
  };

  const lockPassword = async () => {
    if (!window.confirm('Lock the phone and block the client from changing its screen lock password? This requires Device Owner.')) return;
    const data = await runCommand(id, 'lock_password_changes', {
      minLength, pinOnly, password: newPin,
    });
    if (data && !data.warning) setNewPin('');
  };

  const unlockPassword = async () => {
    if (!window.confirm('Allow the client to change the screen lock password again?')) return;
    await runCommand(id, 'unlock_password_changes', {});
  };

  const loadDpcStatus = async () => {
    const data = await runCommand(id, 'dpc_status', {}, { successMessage: 'Policy status loaded' });
    if (data) setDpcStatus(data);
  };

  const dpcToggle = async (cmd: string, args: Record<string, any>, label: string) => {
    const data = await runCommand(id, cmd, args, { successMessage: `${label} applied` });
    if (data) loadDpcStatusSilent();
    return data;
  };

  // Accessibility actions are deliberately separate: on/off controls the
  // PhoneLink service itself; block/allow only changes the Device Owner
  // permitted-services lock. Older phone apps lack accessibility_on/off —
  // `on` falls back to the legacy permit command.
  const accessibilityAction = async (action: 'on' | 'off' | 'block' | 'allow') => {
    try {
      let data: any;
      if (action === 'on') {
        try {
          data = await sendCommand(id, 'accessibility_on', {});
        } catch (e: any) {
          if (!/unknown command/.test(e?.message || '')) throw e;
          data = await sendCommand(id, 'dpc_permit_accessibility', { enable: true });
        }
      } else if (action === 'off') {
        data = await sendCommand(id, 'accessibility_off', {});
      } else if (action === 'block') {
        data = await sendCommand(id, 'dpc_permit_accessibility', { action: 'block', enable: true });
      } else {
        data = await sendCommand(id, 'dpc_permit_accessibility', { action: 'allow', enable: false });
      }
      let status: any = null;
      try { status = await sendCommand(id, 'dpc_accessibility_status', {}); } catch { /* best effort */ }
      const msg = action === 'on'
        ? (status?.active ? 'Accessibility on — service active' : `Accessibility on requested but service not active yet${data?.reason ? ` (${data.reason})` : ''}`)
        : action === 'off'
          ? (status && !status.active ? 'Accessibility off' : 'Accessibility off requested — service may still be stopping')
          : action === 'block'
            ? 'Accessibility block on — only PhoneLink may provide accessibility services'
            : 'Accessibility allow on — restriction cleared';
      toast(msg, action === 'on' && status && !status.active ? 'warn' : 'ok');
      loadDpcStatusSilent();
    } catch (e: any) {
      toast(`Accessibility ${action} failed: ${e?.message || e}`, 'error');
    }
  };

  const loadDpcStatusSilent = async () => {
    try {
      const data = await sendCommand(id, 'dpc_status', {});
      setDpcStatus(data);
    } catch { /* status is best-effort */ }
  };

  const loadProvisionCmd = async () => {
    const data = await runCommand(id, 'dpc_provision_command', {});
    if (data?.command) setProvisionCmd(data.command);
  };

  const loadAuditLogs = async () => {
    const data = await runCommand(id, 'dpc_audit_logs', {});
    if (data) setAuditLogs(data.logs || []);
  };

  const unenroll = async () => {
    const token = window.prompt('Recovery token (from policy status / provisioning):');
    if (!token) return;
    if (!window.confirm('Unenroll Device Owner from this phone? Management policies will be removed.')) return;
    await runCommand(id, 'dpc_unenroll', { recoveryToken: token });
  };

  const confirmWipe = async () => {
    if (wipeName.trim() !== deviceName(device)) { toast('Device name does not match', 'error'); return; }
    if (!wipePassword) { toast('Admin password is required', 'error'); return; }
    setWipeOpen(false);
    try {
      await sendCommand(id, 'wipe_data', { wipeExternal: false }, { confirmPassword: wipePassword, timeoutMs: 120000 });
      toast('Wipe command accepted', 'ok');
    } catch (e: any) {
      toast(`Wipe failed: ${e.message}`, 'error');
    }
    setWipePassword('');
  };

  const posture: { label: string; ok: boolean }[] = [];
  if (device.grants) {
    const g: any = device.grants;
    const add = (label: string, key: string) => {
      if (typeof g[key] === 'boolean') posture.push({ label, ok: g[key] });
    };
    add('Device Owner', 'deviceOwner');
    add('Device Admin', 'admin');
    add('Accessibility', 'accessibility');
    add('File access', 'storage');
    add('Location', 'location');
    add('Microphone', 'microphone');
  }

  return (
    <div className="sec-stack">
      <section className="card sec-panel">
        <div className="sec-head">
          <div>
            <h3>Posture</h3>
            <p className="small dim hint">Grants reported by the agent, plus live Device Owner status.</p>
          </div>
          <button className="ghost" onClick={loadDpcStatus}>Refresh policy status</button>
        </div>
        {posture.length ? (
          <div className="grant-grid">
            {posture.map((p) => (
              <span key={p.label} className={`grant-badge ${p.ok ? 'grant-ok' : 'grant-no'}`}>{p.label}: {p.ok ? 'Yes' : 'No'}</span>
            ))}
          </div>
        ) : (
          <p className="small dim hint">No grant report from this device yet.</p>
        )}
        {dpcStatus ? (
          <dl className="kv" style={{ marginTop: 10 }}>
            <dt>Device Owner</dt><dd>{dpcStatus.deviceOwner ? 'Yes' : 'No'}</dd>
            <dt>Device Admin</dt><dd>{dpcStatus.admin ? 'Yes' : 'No'}</dd>
            <dt>Provisioned</dt><dd>{dpcStatus.provisioned ? 'Yes' : 'No'}</dd>
            <dt>Accessibility Policy</dt><dd>{dpcStatus.accessibilityPermitted ? 'Locked to PhoneLink' : 'Not restricted'}</dd>
            {dpcStatus.recoveryToken ? <><dt>Recovery Token</dt><dd><code>{dpcStatus.recoveryToken}</code></dd></> : null}
          </dl>
        ) : (
          <p className="small dim hint" style={{ marginTop: 8 }}>Load live policy status to see Device Owner state, accessibility policy, and the recovery token.</p>
        )}
      </section>

      <section className="card sec-panel">
        <h3>Screen lock</h3>
        <p className="small dim hint">Password rules, the lock PIN, and the Device Owner freeze.</p>
        <div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Password rules</span>
              <span className="sec-desc">Minimum length 4–16. PIN-only allows digits only.</span>
            </div>
            <div className="sec-controls">
              <label className="small dim" htmlFor="sec-min-length">Min length</label>
              <input id="sec-min-length" type="number" min={4} max={16} value={minLength} onChange={(e) => setMinLength(Number(e.target.value))} />
              <label className="small" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" checked={pinOnly} onChange={(e) => setPinOnly(e.target.checked)} /> PIN-only
              </label>
              <button className="primary" onClick={applyRules}>Apply rules</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Lock PIN</span>
              <span className="sec-desc">Set or replace the screen lock PIN (minimum 4 characters).</span>
            </div>
            <div className="sec-controls">
              <input id="sec-new-pin" type="password" placeholder="New PIN" aria-label="New screen lock PIN" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
              <button className="primary" onClick={setPin}>Set PIN</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Freeze password</span>
              <span className="sec-desc">Device Owner only. Locks the phone and blocks the client from changing its password; unlock releases the freeze.</span>
            </div>
            <div className="sec-controls">
              <button className="warn-btn" onClick={lockPassword}>Lock &amp; freeze</button>
              <button onClick={unlockPassword}>Unlock</button>
            </div>
          </div>
        </div>
      </section>

      <section className="card sec-panel">
        <h3>Device Owner policies</h3>
        <p className="small dim hint">Restrictions and password policy enforced by the Device Owner app.</p>
        <div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Accessibility service</span>
              <span className="sec-desc">On/off controls the PhoneLink service itself. Block locks permitted services to PhoneLink only; Allow clears that lock. On/off does not change the lock.</span>
            </div>
            <div className="sec-controls">
              <button className="primary" onClick={() => void accessibilityAction('on')}>Turn on</button>
              <button onClick={() => void accessibilityAction('off')}>Turn off</button>
              <button className="warn-btn" onClick={() => void accessibilityAction('block')}>Block others</button>
              <button onClick={() => void accessibilityAction('allow')}>Allow others</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Restrictions</span>
              <span className="sec-desc">Apply or clear the standard Device Owner restriction set.</span>
            </div>
            <div className="sec-controls">
              <button className="warn-btn" onClick={() => void dpcToggle('dpc_apply_restrictions', {}, 'Restrictions applied')}>Apply restrictions</button>
              <button onClick={() => void dpcToggle('dpc_clear_restrictions', {}, 'Restrictions cleared')}>Clear restrictions</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Installs &amp; uninstalls</span>
              <span className="sec-desc">PhoneLink itself stays protected from uninstall either way.</span>
            </div>
            <div className="sec-controls">
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_install_blocked', { blocked: true }, 'Installs blocked')}>Block installs</button>
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_install_blocked', { blocked: false }, 'Installs allowed')}>Allow installs</button>
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_uninstall_blocked', { blocked: true }, 'Uninstalls blocked')}>Block uninstalls</button>
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_uninstall_blocked', { blocked: false }, 'Uninstalls allowed')}>Allow uninstalls</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Password complexity</span>
              <span className="sec-desc">Minimum complexity level enforced by Device Owner.</span>
            </div>
            <div className="sec-controls">
              <label className="small dim" htmlFor="dpc-complexity">Complexity</label>
              <select id="dpc-complexity" value={complexity} onChange={(e) => setComplexity(Number(e.target.value))}>
                {COMPLEXITY_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
              <button className="ghost" onClick={() => void runCommand(id, 'dpc_set_password_complexity', { complexity })}>Set complexity</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Minimum password length</span>
              <span className="sec-desc">Enforced length, 1–16 characters.</span>
            </div>
            <div className="sec-controls">
              <label className="small dim" htmlFor="dpc-min-length">Min length</label>
              <input id="dpc-min-length" type="number" min={1} max={16} value={dpcMinLength} onChange={(e) => setDpcMinLength(Number(e.target.value))} />
              <button className="ghost" onClick={() => void runCommand(id, 'dpc_set_min_password_length', { length: dpcMinLength })}>Set min length</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Provisioning &amp; recovery</span>
              <span className="sec-desc">ADB command for already-set-up phones, or unenroll Device Owner with the recovery token.</span>
            </div>
            <div className="sec-controls">
              <button className="ghost" onClick={loadProvisionCmd}>Show provisioning command</button>
              <button className="warn-btn" onClick={unenroll}>Unenroll Device Owner…</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Device session</span>
              <span className="sec-desc">Grant storage access, or read the on-device policy audit log.</span>
            </div>
            <div className="sec-controls">
              <button className="ghost" onClick={() => void runCommand(id, 'storage_grant', { successMessage: 'Storage permissions granted' })}>Grant storage access</button>
              <button className="ghost" onClick={loadAuditLogs}>Show audit log</button>
            </div>
          </div>
        </div>
        {provisionCmd ? <pre className="sec-pre">{provisionCmd}</pre> : null}
        {auditLogs ? (
          <div style={{ marginTop: 14 }}>
            <h4>On-device audit log</h4>
            {auditLogs.length ? (
              <div className="log">{auditLogs.map((line, i) => <div key={i} className="log-entry"><span className="log-detail">{line}</span></div>)}</div>
            ) : <p className="small dim">No audit entries.</p>}
          </div>
        ) : null}
      </section>

      <section className="card sec-panel">
        <h3>Power &amp; message</h3>
        <p className="small dim hint">Show a toast on the phone screen, or restart / shut it down.</p>
        <div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Toast message</span>
              <span className="sec-desc">Shows a message on the phone screen.</span>
            </div>
            <div className="sec-controls" style={{ flex: '1 1 320px' }}>
              <input
                id="sec-toast" type="text" placeholder="Show message on phone screen…" aria-label="Toast message"
                style={{ flex: '1 1 200px', width: 'auto', minWidth: 0 }}
                value={toastMessage} onChange={(e) => setToastMessage(e.target.value)}
              />
              <button className="primary" onClick={async () => {
                const message = toastMessage.trim();
                if (!message) return;
                const data = await runCommand(id, 'toast', { message });
                if (data) setToastMessage('');
              }}>Show toast</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Restart</span>
              <span className="sec-desc">Restarts the phone.</span>
            </div>
            <div className="sec-controls">
              <button onClick={async () => { if (window.confirm('Restart the phone?')) await runCommand(id, 'reboot', {}, { timeoutMs: 60000 }); }}>Restart phone</button>
            </div>
          </div>
          <div className="sec-row">
            <div className="sec-label">
              <span className="sec-name">Shut down</span>
              <span className="sec-desc">Shuts the phone down.</span>
            </div>
            <div className="sec-controls">
              <button className="warn-btn" onClick={async () => { if (window.confirm('Shut down the phone?')) await runCommand(id, 'shutdown', {}, { timeoutMs: 60000 }); }}>Shut down phone</button>
            </div>
          </div>
        </div>
      </section>

      <section className="card sec-panel sec-danger">
        <div className="sec-row">
          <div className="sec-label">
            <h3>Factory wipe</h3>
            <span className="sec-desc">Erases all data on this phone. Requires the device name and your admin password.</span>
          </div>
          <div className="sec-controls">
            <button className="danger-btn" onClick={() => { setWipeName(''); setWipePassword(''); setWipeOpen(true); }}>Erase all data…</button>
          </div>
        </div>
      </section>

      {wipeOpen && (
        <Modal title="Confirm factory wipe" onClose={() => setWipeOpen(false)}>
          <p className="small">This will erase all data on the client device. Type the device name and your admin password to confirm:</p>
          <div className="field">
            <label htmlFor="wipe-device-name">Device name</label>
            <input id="wipe-device-name" type="text" placeholder="Type device name exactly" value={wipeName} onChange={(e) => setWipeName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="wipe-admin-password">Admin password</label>
            <input id="wipe-admin-password" type="password" placeholder="Your admin password" value={wipePassword} onChange={(e) => setWipePassword(e.target.value)} />
          </div>
          <div className="row">
            <button className="ghost" onClick={() => setWipeOpen(false)}>Cancel</button>
            <button className="danger-btn" onClick={confirmWipe}>Erase now</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
