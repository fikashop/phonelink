'use client';

import { Modal } from '@/components/ui';
import { api, apiOrigin } from '@/lib/api';
import { useConsole } from '@/lib/console';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export default function EnrollPage() {
  const { toast, upsertDevice } = useConsole();
  const router = useRouter();
  const [alias, setAlias] = useState('');
  const [qr, setQr] = useState<{ src: string; text: string } | null>(null);
  const [showTokenForm, setShowTokenForm] = useState(false);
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
      <p className="page-sub">Link new client phones to your administrator account.</p>

      <div className="cards">
        <div className="card">
          <h3>Link by QR code</h3>
          <p className="small dim">Generate a QR code and scan it with the client phone to link it.</p>
          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="invite-alias">Device alias (optional)</label>
            <input id="invite-alias" type="text" placeholder="Optional device alias (leave blank for phone model)" value={alias} onChange={(e) => setAlias(e.target.value)} />
          </div>
          <button className="primary" disabled={busy} onClick={createInvite}>Create pairing QR</button>
        </div>

        <div className="card">
          <h3>Link by client token</h3>
          {showTokenForm ? (
            <>
              <p className="small dim">Enter the pairing token from the client device.</p>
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
                <input id="pairing-alias" type="text" placeholder="e.g. My Phone" value={tokenAlias} onChange={(e) => setTokenAlias(e.target.value)} />
              </div>
              {tokenError ? <p className="small" style={{ color: 'var(--err)' }}>{tokenError}</p> : null}
              <div className="row">
                <button className="primary" disabled={busy} onClick={linkByToken}>Link</button>
                <button className="ghost" onClick={() => { setShowTokenForm(false); setPairingToken(''); setTokenAlias(''); setTokenError(''); }}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <p className="small dim">Create a token for the phone to link with.</p>
              <button className="ghost" onClick={() => setShowTokenForm(true)}>Link by client token…</button>
            </>
          )}
        </div>

        <div className="card">
          <h3>Factory-reset Device Owner QR</h3>
          <p className="small dim">
            For a <strong>new or factory-reset</strong> phone: generate this QR, then scan it from
            the Android <strong>Setup Wizard</strong>’s welcome screen — <strong>not</strong> from
            inside PhoneLink. The phone downloads the agent, enrolls as Device Owner with no
            USB/ADB, and links to your account automatically.
          </p>
          <p className="small dim">
            Prefer ADB? On already-set-up phones it still works: open the device →
            Security &amp; Policies → <em>Provisioning Command</em> and run the command shown there.
          </p>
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
          <label className="small dim" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <input type="checkbox" checked={provWifiHidden} onChange={(e) => setProvWifiHidden(e.target.checked)} />
            Hidden network
          </label>
          <button className="primary" disabled={busy} onClick={createProvisioningQr}>Create Device Owner QR</button>
        </div>
      </div>

      {qr && (
        <Modal title="Link new client phone" onClose={() => setQr(null)}>
          <div className="qr-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.src} alt="pairing QR" />
            <p className="small dim">Open PhoneLink on the Client phone, grant permissions, and scan this QR code to link.</p>
            <div className="qr-code-text">{qr.text}</div>
          </div>
        </Modal>
      )}

      {provQr && (
        <Modal title="Device Owner QR — factory-reset phone" onClose={() => setProvQr(null)}>
          <div className="qr-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={provQr.src} alt="device owner provisioning QR" />
            <p className="small dim">
              On a factory-reset phone, choose the QR-code option in the Android Setup Wizard and
              scan this code. The phone will download PhoneLink, become the Device Owner, and link
              to your account automatically. Generate a fresh QR if the invite expires.
            </p>
            {provQr.warning ? <p className="small" style={{ color: 'var(--err)' }}>{provQr.warning}</p> : null}
            <div className="qr-code-text">{provQr.text}</div>
          </div>
        </Modal>
      )}
    </div>
  );
}
