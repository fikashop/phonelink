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

  return (
    <div>
      <div className="cards">
        <div className="card">
          <h3>Set Lock Screen Password Rules</h3>
          <div className="field">
            <label htmlFor="sec-min-length">Minimum Length</label>
            <input id="sec-min-length" type="number" min={4} max={16} value={minLength} onChange={(e) => setMinLength(Number(e.target.value))} />
          </div>
          <div className="field checkbox-field">
            <label>
              <input type="checkbox" checked={pinOnly} onChange={(e) => setPinOnly(e.target.checked)} /> PIN-only (numeric only)
            </label>
          </div>
          <button className="primary" onClick={applyRules}>Apply Password Rules</button>
        </div>

        <div className="card">
          <h3>Change Screen Lock PIN / Password</h3>
          <div className="field">
            <label htmlFor="sec-new-pin">New Screen Lock PIN</label>
            <input id="sec-new-pin" type="password" placeholder="min 4 characters" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
          </div>
          <div className="row">
            <button className="primary" onClick={setPin}>Set Screen Lock</button>
            <button className="warn-btn" onClick={lockPassword}>Lock &amp; Freeze Password</button>
            <button onClick={unlockPassword}>Unlock Password</button>
          </div>
          <p className="small dim">Freeze requires Device Owner. It locks the phone and makes the screen lock password managed so the client cannot change it. Enter a new PIN above first if needed. Unlock Password releases that freeze so the client can change it again.</p>
        </div>

        <div className="card">
          <h3>Power &amp; Emergency</h3>
          <div className="row">
            <button className="warn-btn" onClick={async () => { if (window.confirm('Shut down the phone?')) await runCommand(id, 'shutdown', {}, { timeoutMs: 60000 }); }}>Shut Down Phone</button>
            <button className="warn-btn" onClick={async () => { if (window.confirm('Restart the phone?')) await runCommand(id, 'reboot', {}, { timeoutMs: 60000 }); }}>Restart Phone</button>
            <button className="danger-btn" onClick={() => { setWipeName(''); setWipePassword(''); setWipeOpen(true); }}>Erase All Data (Factory Wipe)</button>
          </div>
          <p className="small dim">Wipe requires admin password confirmation + typed device name.</p>
        </div>

        <div className="card">
          <h3>Send Toast to Client Phone</h3>
          <div className="field">
            <label htmlFor="sec-toast">Message</label>
            <input id="sec-toast" type="text" placeholder="Show message on phone screen…" value={toastMessage} onChange={(e) => setToastMessage(e.target.value)} />
          </div>
          <button className="primary" onClick={async () => {
            const message = toastMessage.trim();
            if (!message) return;
            const data = await runCommand(id, 'toast', { message });
            if (data) setToastMessage('');
          }}>Show Toast</button>
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>Device Owner Policies (DPC)</h3>
        <div className="row" style={{ marginBottom: 12 }}>
          <button className="ghost" onClick={loadDpcStatus}>Refresh Policy Status</button>
          <button className="ghost" onClick={loadProvisionCmd}>Show Provisioning Command</button>
          <button className="ghost" onClick={loadAuditLogs}>Show On-Device Audit Log</button>
          <button className="ghost" onClick={() => void runCommand(id, 'storage_grant', { successMessage: 'Storage permissions granted' })}>Grant Storage Access</button>
        </div>

        {dpcStatus ? (
          <dl className="kv" style={{ marginBottom: 14 }}>
            <dt>Device Owner</dt><dd>{dpcStatus.deviceOwner ? 'Yes' : 'No'}</dd>
            <dt>Device Admin</dt><dd>{dpcStatus.admin ? 'Yes' : 'No'}</dd>
            <dt>Provisioned</dt><dd>{dpcStatus.provisioned ? 'Yes' : 'No'}</dd>
            <dt>Accessibility Policy</dt><dd>{dpcStatus.accessibilityPermitted ? 'Locked to PhoneLink' : 'Not restricted'}</dd>
            {dpcStatus.recoveryToken ? <><dt>Recovery Token</dt><dd><code>{dpcStatus.recoveryToken}</code></dd></> : null}
          </dl>
        ) : (
          <p className="small dim">Load policy status to see Device Owner state, accessibility policy, and recovery token.</p>
        )}

        <div className="cards" style={{ marginTop: 6 }}>
          <div className="card">
            <h4>Accessibility Service Policy</h4>
            <p className="small dim">ON blocks all accessibility services through Device Owner (including PhoneLink itself). OFF clears the restriction.</p>
            <div className="row">
              <button className="warn-btn" onClick={() => void dpcToggle('dpc_permit_accessibility', { enable: true }, 'Accessibility blocked')}>Block Accessibility</button>
              <button onClick={() => void dpcToggle('dpc_permit_accessibility', { enable: false }, 'Accessibility restriction cleared')}>Allow Accessibility</button>
            </div>
          </div>
          <div className="card">
            <h4>Restrictions &amp; Installs</h4>
            <div className="row">
              <button className="warn-btn" onClick={() => void dpcToggle('dpc_apply_restrictions', {}, 'Restrictions applied')}>Apply Restrictions</button>
              <button onClick={() => void dpcToggle('dpc_clear_restrictions', {}, 'Restrictions cleared')}>Clear Restrictions</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_install_blocked', { blocked: true }, 'Installs blocked')}>Block Installs</button>
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_install_blocked', { blocked: false }, 'Installs allowed')}>Allow Installs</button>
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_uninstall_blocked', { blocked: true }, 'Uninstalls blocked')}>Block Uninstalls</button>
              <button className="ghost" onClick={() => void dpcToggle('dpc_set_uninstall_blocked', { blocked: false }, 'Uninstalls allowed')}>Allow Uninstalls</button>
            </div>
            <p className="small dim" style={{ marginTop: 8 }}>PhoneLink itself stays protected from uninstall either way.</p>
          </div>
          <div className="card">
            <h4>Password Complexity &amp; Length</h4>
            <div className="field">
              <label htmlFor="dpc-complexity">Complexity</label>
              <select id="dpc-complexity" value={complexity} onChange={(e) => setComplexity(Number(e.target.value))}>
                {COMPLEXITY_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </div>
            <button className="ghost" onClick={() => void runCommand(id, 'dpc_set_password_complexity', { complexity })}>Set Complexity</button>
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="dpc-min-length">Minimum Password Length (1–16)</label>
              <input id="dpc-min-length" type="number" min={1} max={16} value={dpcMinLength} onChange={(e) => setDpcMinLength(Number(e.target.value))} />
            </div>
            <button className="ghost" onClick={() => void runCommand(id, 'dpc_set_min_password_length', { length: dpcMinLength })}>Set Min Length</button>
          </div>
          <div className="card">
            <h4>Device Owner Management</h4>
            <p className="small dim">Provisioning command (ADB) and unenroll require Device Owner signals from the device; failures are reported by the device.</p>
            <div className="row">
              <button className="ghost" onClick={loadProvisionCmd}>Provisioning Command</button>
              <button className="warn-btn" onClick={unenroll}>Unenroll Device Owner…</button>
            </div>
            {provisionCmd ? <pre style={{ marginTop: 10 }}>{provisionCmd}</pre> : null}
          </div>
        </div>

        {auditLogs ? (
          <div style={{ marginTop: 14 }}>
            <h4>On-Device Audit Log</h4>
            {auditLogs.length ? (
              <div className="log">{auditLogs.map((line, i) => <div key={i} className="log-entry"><span className="log-detail">{line}</span></div>)}</div>
            ) : <p className="small dim">No audit entries.</p>}
          </div>
        ) : null}
      </div>

      {wipeOpen && (
        <Modal title="Confirm Factory Wipe" onClose={() => setWipeOpen(false)}>
          <p className="small">This will erase all data on the client device. Type the device name and your admin password to confirm:</p>
          <div className="field">
            <label htmlFor="wipe-device-name">Device Name</label>
            <input id="wipe-device-name" type="text" placeholder="Type device name exactly" value={wipeName} onChange={(e) => setWipeName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="wipe-admin-password">Admin Password</label>
            <input id="wipe-admin-password" type="password" placeholder="Your admin password" value={wipePassword} onChange={(e) => setWipePassword(e.target.value)} />
          </div>
          <div className="row">
            <button className="ghost" onClick={() => setWipeOpen(false)}>Cancel</button>
            <button className="danger-btn" onClick={confirmWipe}>Erase Now</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
