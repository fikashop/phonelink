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
          <h3>Link by QR Code</h3>
          <p className="small dim">QR Code generated should be scanned with the client phone.</p>
          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="invite-alias">Device Alias (optional)</label>
            <input id="invite-alias" type="text" placeholder="Optional device alias (leave blank for phone model)" value={alias} onChange={(e) => setAlias(e.target.value)} />
          </div>
          <button className="primary" disabled={busy} onClick={createInvite}>Create Pairing QR</button>
        </div>

        <div className="card">
          <h3>Link by Client Token</h3>
          {showTokenForm ? (
            <>
              <p className="small dim">Enter the pairing token from the client device.</p>
              <div className="field">
                <label htmlFor="pairing-token">Pairing Token</label>
                <input
                  id="pairing-token" type="text" placeholder="Paste pairing token…" autoComplete="off" spellCheck={false}
                  value={pairingToken} onChange={(e) => setPairingToken(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void linkByToken(); }}
                />
              </div>
              <div className="field">
                <label htmlFor="pairing-alias">Device Alias (optional)</label>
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
              <p className="small dim"></p>
              <button className="ghost" onClick={() => setShowTokenForm(true)}>Link by Client Token…</button>
            </>
          )}
        </div>

        <div className="card">
          <h3>Device Owner Provisioning</h3>
          <p className="small dim">
            Zero-touch / factory-reset QR provisioning is deferred in the current backend release.
            To make an enrolled phone a Device Owner, open the device → Security &amp; Policies →
            <em> Provisioning Command</em> and run the ADB command shown there on that phone.
          </p>
          <a href="/console/devices"><button className="ghost">Go to Devices</button></a>
        </div>
      </div>

      {qr && (
        <Modal title="Link New Client Phone" onClose={() => setQr(null)}>
          <div className="qr-box">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.src} alt="pairing QR" />
            <p className="small dim">Open PhoneLink on the Client phone, grant permissions, and scan this QR code to link.</p>
            <div className="qr-code-text">{qr.text}</div>
          </div>
        </Modal>
      )}
    </div>
  );
}
