'use client';

import { Modal } from '@/components/ui';
import { api, apiOrigin } from '@/lib/api';
import { useConsole } from '@/lib/console';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

type MethodKey = 'qr' | 'token' | 'provisioning';

function MethodChevron() {
  return (
    <svg className="method-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export default function EnrollPage() {
  const { toast, upsertDevice } = useConsole();
  const router = useRouter();
  const [method, setMethod] = useState<MethodKey | null>(null);
  const toggleMethod = (next: MethodKey) => setMethod((cur) => (cur === next ? null : next));
  const [alias, setAlias] = useState('');
  const [qr, setQr] = useState<{ src: string; text: string } | null>(null);
  const [pairingToken, setPairingToken] = useState('');
  const [tokenAlias, setTokenAlias] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [busy, setBusy] = useState(false);
  const [provAlias, setProvAlias] = useState('');
  const [provWifiSsid, setProvWifiSsid] = useState('');
  const [provWifiPassword, setProvWifiPassword] = useState('');
  const [provWifiHidden, setProvWifiHidden] = useState(false);
  const [provQr, setProvQr] = useState<{ src: string; text: string; warning?: string | null } | null>(null);

  const createInvite = async () => {
    setBusy(true);
    try {
      const res: any = await api('/api/pairing/admin-invite', {
        method: 'POST',
        body: JSON.stringify({ serverUrl: apiOrigin(), alias: alias.trim() || undefined }),
      });
      const src = typeof res.qr === 'string' && res.qr.startsWith('data:')
        ? res.qr
        : `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(res.qr)}`;
      setQr({
        src,
        text: `Invite expires: ${new Date(res.expiresAt).toLocaleTimeString()}`,
      });
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const createProvisioningQr = async () => {
    setBusy(true);
    try {
      const res: any = await api('/api/provisioning/qr', {
        method: 'POST',
        body: JSON.stringify({
          alias: provAlias.trim() || undefined,
          wifiSsid: provWifiSsid.trim() || undefined,
          wifiPassword: provWifiPassword || undefined,
          wifiHidden: provWifiHidden || undefined,
        }),
      });
      const lines = [
        `Enrolls as Device Owner · agent ${res.versionName || ''}`.trim(),
        `Invite expires: ${new Date(res.expiresAt).toLocaleString()}`,
      ];
      setProvQr({ src: res.qr, text: lines.join(' · '), warning: res.warning });
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const linkByToken = async () => {
    setTokenError('');
    if (!pairingToken.trim()) { setTokenError('Pairing token is required.'); return; }
    setBusy(true);
    try {
      const res: any = await api('/api/pairing/claim', {
        method: 'POST',
        body: JSON.stringify({ pairingToken: pairingToken.trim(), alias: tokenAlias.trim() || undefined }),
      });
      toast(`Device linked: ${(res.device?.alias || res.device?.model || 'device')}`, 'ok');
      if (res.device) upsertDevice(res.device);
      router.push('/console/devices');
    } catch (e: any) {
      setTokenError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h1 className="page-title">Enrollment &amp; Provisioning</h1>
      <p className="page-sub">No IT team needed. Pick a method below — if you can scan a QR code, you can enroll a phone.</p>

      <ol className="enroll-steps" aria-label="How enrollment works">
        <li>Pick how to link</li>
        <li>Scan or enter the code</li>
        <li>The phone appears in your console</li>
      </ol>
      <p className="small dim hint enroll-data-note">
        Have important data on the phone you can’t lose? Don’t factory-reset it — use the <strong>USB option</strong> instead:
        link the already-set-up phone by QR or token, or provision it over USB/ADB, and everything stays intact.
        Factory-reset QR is only for new or empty phones.
      </p>

      <div className="method-list">
        <section className={`card method-card${method === 'qr' ? ' selected' : ''}`}>
          <button
            type="button"
            className="method-head"
            aria-expanded={method === 'qr'}
            aria-controls="method-qr-body"
            onClick={() => toggleMethod('qr')}
          >
            <span>
              <span className="method-title">Link by QR</span>
              <span className="method-desc">Generate a code the client phone scans to link.</span>
            </span>
            <MethodChevron />
          </button>
          {method === 'qr' && (
            <div id="method-qr-body" className="method-body">
              <div className="field">
                <label htmlFor="invite-alias">Device alias (optional)</label>
                <input id="invite-alias" type="text" placeholder="Optional device alias" value={alias} onChange={(e) => setAlias(e.target.value)} />
              </div>
              <button className="primary" disabled={busy} onClick={createInvite}>Create pairing QR</button>
            </div>
          )}
        </section>

        <section className={`card method-card${method === 'token' ? ' selected' : ''}`}>
          <button
            type="button"
            className="method-head"
            aria-expanded={method === 'token'}
            aria-controls="method-token-body"
            onClick={() => toggleMethod('token')}
          >
            <span>
              <span className="method-title">Link by token</span>
              <span className="method-desc">Enter a pairing token from the client device.</span>
            </span>
            <MethodChevron />
          </button>
          {method === 'token' && (
            <div id="method-token-body" className="method-body">
              <div className="field">
                <label htmlFor="pairing-token">Pairing token</label>
                <input
                  id="pairing-token" type="text" placeholder="Paste pairing token…" autoComplete="off" spellCheck={false}
                  value={pairingToken} onChange={(e) => setPairingToken(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void linkByToken(); }}
                />
              </div>
              <div className="field">
                <label htmlFor="pairing-alias">Device alias (optional)</label>
                <input id="pairing-alias" type="text" placeholder="Optional device alias" value={tokenAlias} onChange={(e) => setTokenAlias(e.target.value)} />
              </div>
              {tokenError ? <p className="small hint" style={{ color: 'var(--err)' }}>{tokenError}</p> : null}
              <div className="row">
                <button className="primary" disabled={busy} onClick={linkByToken}>Link</button>
                <button className="ghost" onClick={() => { setMethod(null); setPairingToken(''); setTokenAlias(''); setTokenError(''); }}>Cancel</button>
              </div>
            </div>
          )}
        </section>

        <section className={`card method-card${method === 'provisioning' ? ' selected' : ''}`}>
          <button
            type="button"
            className="method-head"
            aria-expanded={method === 'provisioning'}
            aria-controls="method-provisioning-body"
            onClick={() => toggleMethod('provisioning')}
          >
            <span>
              <span className="method-title">QR code provisioning</span>
              <span className="method-desc">New or factory-reset phone? We offer QR provisioning — enroll as Device Owner via the Setup Wizard, no USB/ADB needed.</span>
            </span>
            <MethodChevron />
          </button>
          {method === 'provisioning' && (
            <div id="method-provisioning-body" className="method-body">
              <p className="small dim hint">Scan in the Android <strong>Setup Wizard</strong> — <strong>not</strong> inside PhoneLink. The phone installs PhoneLink, becomes Device Owner, and links automatically.</p>
              <p className="small dim hint">Already set up — or have data you can’t lose? Skip the factory reset and use <strong>USB/ADB</strong> instead → Security &amp; Policies → <em>Provisioning Command</em>. Nothing is erased.</p>
              <div className="field" style={{ marginTop: 12 }}>
                <label htmlFor="prov-alias">Device alias (optional)</label>
                <input id="prov-alias" type="text" placeholder="Optional device alias" value={provAlias} onChange={(e) => setProvAlias(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="prov-wifi-ssid">Wi-Fi network (optional)</label>
                <input id="prov-wifi-ssid" type="text" placeholder="SSID the phone should join during setup" value={provWifiSsid} onChange={(e) => setProvWifiSsid(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="prov-wifi-password">Wi-Fi password (optional)</label>
                <input id="prov-wifi-password" type="password" placeholder="Leave blank for open networks" value={provWifiPassword} onChange={(e) => setProvWifiPassword(e.target.value)} />
              </div>
              <div className="field checkbox-field">
                <label className="small">
                  <input type="checkbox" checked={provWifiHidden} onChange={(e) => setProvWifiHidden(e.target.checked)} />
                  Hidden network
                </label>
              </div>
              <button className="primary" disabled={busy} onClick={createProvisioningQr}>Create Device Owner QR</button>
            </div>
          )}
        </section>
      </div>

      {qr && (
        <Modal title="Link new client phone" onClose={() => setQr(null)}>
          <div className="qr-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.src} alt="pairing QR" />
            <p className="small dim hint">Open PhoneLink on the client phone, grant permissions, and scan this QR code to link.</p>
            <div className="qr-code-text">{qr.text}</div>
          </div>
        </Modal>
      )}

      {provQr && (
        <Modal title="Device Owner QR — factory-reset phone" onClose={() => setProvQr(null)}>
          <div className="qr-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={provQr.src} alt="device owner provisioning QR" />
            <p className="small dim hint">
              On a factory-reset phone, scan this code in the Setup Wizard. PhoneLink downloads,
              becomes Device Owner, and links automatically. Generate a fresh QR if it expires.
            </p>
            {provQr.warning ? <p className="small" style={{ color: 'var(--err)' }}>{provQr.warning}</p> : null}
            <div className="qr-code-text">{provQr.text}</div>
          </div>
        </Modal>
      )}
    </div>
  );
}
