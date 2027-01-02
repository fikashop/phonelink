import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import FeaturePage from '@/components/marketing/FeaturePage';
import { PLATFORM_PAGES } from '@/lib/marketing';

const data = PLATFORM_PAGES.find((p) => p.path === '/platform/remote-support')!;
export const metadata: Metadata = { title: data.metaTitle, description: data.metaDescription };

function ProofFlow() {
  const steps = [
    { title: 'Phone captures & encrypts', text: 'Each frame/audio chunk is sealed with AES-256-GCM under the ephemeral session key.' },
    { title: 'Relay forwards ciphertext', text: 'The relay routes encrypted packets and session signalling — it never holds the media key.' },
    { title: 'Browser negotiates & decrypts', text: 'ECDH P-256 hello/ack derives the session key in your browser (HKDF-SHA256).' },
    { title: 'Live screen in the console', text: 'Decrypted frames render immediately; screenshots snapshot the rendered frame.' },
  ];
  return (
    <div className="mkt-proof-flow" aria-label="How encrypted mirroring works">
      {steps.map((s, i) => (
        <span className="mkt-proof-step" key={s.title}>
          <span className="mkt-proof-node">
            <strong>{s.title}</strong>
            <span>{s.text}</span>
          </span>
          {i < steps.length - 1 ? <PortalIcon name="arrow-right" className="mkt-proof-arrow" /> : null}
        </span>
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <>
      <FeaturePage data={data} />
      <section className="mkt-section mkt-section--pale" aria-labelledby="mirror-proof-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <p className="mkt-eyebrow">Proof, not promises</p>
            <h2 id="mirror-proof-heading">How the encrypted stream — and the cached frame — actually work</h2>
            <p>
              Mirroring is end-to-end encrypted for negotiated sessions. This diagram
              describes the real packet path; the screenshot above shows the console
              session panel while negotiation is in progress.
            </p>
          </div>
          <ProofFlow />
          <div className="mkt-card-grid mkt-card-grid--3" style={{ marginTop: 18 }}>
            <article className="mkt-card">
              <h3>H.264 live stream</h3>
              <p>Interframes are relayed as ciphertext and decoded only in the browser. There is no standalone cached JPEG to fetch — use the browser screenshot button, which snapshots the frame currently rendered on screen.</p>
            </article>
            <article className="mkt-card">
              <h3>Encrypted JPEG session</h3>
              <p>The relay keeps the latest encrypted frame for the current session only (matching session ID + sequence). A new handshake clears the previous session’s cache.</p>
            </article>
            <article className="mkt-card">
              <h3>Legacy REST cache</h3>
              <p><code>GET /api/devices/&#123;id&#125;/screen/latest</code> returns only a cached legacy plaintext frame, if one exists — otherwise HTTP 404 “no screen frame cached yet”. It never returns the E2E cache.</p>
            </article>
          </div>
          <p className="mkt-section-footnote">
            <Link href="/security" className="mkt-text-link">
              Read how mirroring encryption works <PortalIcon name="arrow-right" />
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}
