import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import ProductMock from '@/components/marketing/ProductMock';

export const metadata: Metadata = {
  title: 'Security',
  description:
    'How PhoneLink authentication, scoped API keys, account boundaries, audit logging, and encrypted screen sharing work in the current product.',
};

const AREAS = [
  {
    title: 'Authentication & sessions',
    text: 'Administrators sign in to the console with account credentials. Console and API access use bearer tokens tied to the authenticated principal.',
  },
  {
    title: 'Scoped API keys',
    text: 'Keys created in Settings carry devices:read or devices:command scope, can expire, and can be revoked by the administrator who owns them. A key inherits its owner’s device access and cannot exceed it; destructive and sensitive commands are blocked for API keys.',
  },
  {
    title: 'Account boundaries',
    text: 'Devices are paired to an administrator account and are visible to that account. The server operator’s top admin account oversees the whole server; ordinary administrators do not see other accounts’ fleets.',
  },
  {
    title: 'Auditability',
    text: 'Console and API-key actions are attributed in audit and per-device activity logs, so administrators can review who ran what, on which device, and when.',
  },
  {
    title: 'Reported device grants',
    text: 'Devices report the permissions they hold. The console surfaces those grants per device and in compliance views, so administrators can review fleet posture against their own expectations.',
  },
  {
    title: 'Screen sharing privacy',
    text: 'Screen sessions negotiate encryption end-to-end between the phone and the administrator’s browser. The relay forwards ciphertext only and drops plaintext frames once a session is encrypted.',
  },
  {
    title: 'Rate limiting',
    text: 'Login, registration, pairing, command, and contact endpoints are rate-limited by the server to slow credential and command abuse.',
  },
  {
    title: 'Your server, your operation',
    text: 'PhoneLink runs on a relay server your organisation operates. Transport termination (for example HTTPS via your reverse proxy) and server hardening follow your deployment, per the project deployment documentation.',
  },
];

export default function SecurityPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page">
        <div className="mkt-wrap mkt-hero-grid">
          <div className="mkt-hero-copy">
            <h1>Keep your business devices under control.</h1>
            <p className="mkt-lede">
              PhoneLink concentrates administrative control in accounts, roles, and scoped keys —
              and records the actions taken with them.
            </p>
            <div className="mkt-actions">
              <Link className="mkt-btn mkt-btn--primary" href="/request-demo">
                Talk to our team <PortalIcon name="arrow-right" />
              </Link>
              <Link className="mkt-btn mkt-btn--quiet" href="/platform/security-policies">
                Security Policies
              </Link>
            </div>
          </div>
          <ProductMock variant="policies" />
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="security-areas-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="security-areas-heading">What the current product actually does</h2>
            <p>
              The controls below are implemented in PhoneLink today. We deliberately make no
              certification claims (such as SOC 2 or ISO 27001) — evaluate the product on these
              mechanisms and your own deployment review.
            </p>
          </div>
          <div className="mkt-card-grid mkt-card-grid--2">
            {AREAS.map((a) => (
              <article className="mkt-card" key={a.title}>
                <h3>{a.title}</h3>
                <p>{a.text}</p>
              </article>
            ))}
          </div>
          <p className="mkt-section-footnote">
            <Link href="/docs" className="mkt-text-link">
              See the API reference for endpoint-level authentication <PortalIcon name="arrow-right" />
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}
