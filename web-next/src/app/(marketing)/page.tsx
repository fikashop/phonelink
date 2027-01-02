import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import ProductMock from '@/components/marketing/ProductMock';
import CtaBand from '@/components/marketing/CtaBand';
import type { MockVariant } from '@/lib/marketing';

export const metadata: Metadata = {
  title: 'Android Device Management for Business',
  description:
    'Take control of your entire Android fleet. PhoneLink lets you manage, secure and monitor business devices from one console, with a documented API for integrations.',
};

const SHOWCASE: Array<{
  title: string;
  text: string;
  points: string[];
  href: string;
  linkLabel: string;
  mock: MockVariant;
  mockTitle: string;
}> = [
  {
    title: 'Device Management',
    text: 'Every enrolled phone in one operational list, with a complete detail view per device for the work that follows.',
    points: [
      'Live status, battery, network, and last-seen per device',
      'Device tabs for security, files, location, mirror, and activity',
      'Search by alias, model, or device ID',
    ],
    href: '/platform/device-management',
    linkLabel: 'Explore Device Management',
    mock: 'devices',
    mockTitle: 'Devices',
  },
  {
    title: 'Security and Policies',
    text: 'Administrative control through accounts, roles, and scoped keys, with reported device grants and an audit trail to review.',
    points: [
      'Scoped, expiring, revocable API keys',
      'Per-device reported grants in compliance views',
      'Audit log of console and API actions',
    ],
    href: '/platform/security-policies',
    linkLabel: 'Explore Security Policies',
    mock: 'policies',
    mockTitle: 'Security & Policies',
  },
  {
    title: 'Remote Operations',
    text: 'Run supported commands on managed phones from the console, mobile admin app, or CLI and read the result in the activity log.',
    points: [
      'Commands dispatched to the paired device, results returned',
      'Per-device activity and command history',
      'Same endpoint available to command-scoped integrations',
    ],
    href: '/platform/remote-management',
    linkLabel: 'Explore Remote Management',
    mock: 'command',
    mockTitle: 'Command Activity',
  },
  {
    title: 'Monitoring and Insights',
    text: 'Dashboard totals and live status updates show fleet health at a glance, with saved location history per device.',
    points: [
      'Online, low-battery, and not-seen-recently counts',
      'Live battery, network, and last-seen updates',
      'Saved location history where devices report it',
    ],
    href: '/platform/device-monitoring',
    linkLabel: 'Explore Device Monitoring',
    mock: 'monitoring',
    mockTitle: 'Dashboard',
  },
  {
    title: 'Application Management',
    text: 'Upload APKs to a versioned library and deploy verified builds to selected devices, now or on a schedule.',
    points: [
      'Immutable versions with SHA-256 and signer checksums',
      'Install, update, and uninstall deployments with per-device progress',
      'Installed-app inventory and available-update indicators',
    ],
    href: '/platform/application-management',
    linkLabel: 'Explore Application Management',
    mock: 'apps',
    mockTitle: 'Apps & Packages',
  },
];

const curlExample = `curl -s -X POST "$BASE/api/devices/$DEVICE_ID/command" \\
  -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '{"cmd":"ring","timeoutMs":15000}' | jq .`;

export default function HomePage() {
  return (
    <div className="mkt-page">
      {/* 1 · Hero */}
      <section className="mkt-hero">
        <div className="mkt-wrap mkt-hero-grid">
          <div className="mkt-hero-copy">
            <h1>Take control of your entire Android fleet.</h1>
            <p className="mkt-lede">One platform to manage, secure and monitor your business devices.</p>
            <p className="mkt-hero-sub">
              Simplify device operations, enforce consistent management through accounts and
              policies, and give your IT team visibility into every managed device.
            </p>
            <div className="mkt-actions">
              <Link className="mkt-btn mkt-btn--primary" href="/request-demo">
                Book a fleet walkthrough <PortalIcon name="arrow-right" />
              </Link>
              <Link className="mkt-btn mkt-btn--quiet" href="/platform">
                Explore the Platform
              </Link>
            </div>
          </div>
          <ProductMock variant="monitoring" priority />
        </div>
      </section>

      {/* 2 · Positioning */}
      <section className="mkt-section mkt-section--tight" aria-labelledby="home-positioning-heading">
        <div className="mkt-wrap mkt-section-head mkt-section-head--center">
          <h2 id="home-positioning-heading">Everything your business devices need. In one place.</h2>
          <p>
            Centralize device operations, improve visibility, and give your IT team the tools to
            manage business Android devices from a single console instead of chasing individual
            phones across sites.
          </p>
          <ul className="mkt-checklist mkt-checklist--center">
            <li><PortalIcon name="check" /> Centralized operations</li>
            <li><PortalIcon name="check" /> Fleet-wide visibility</li>
            <li><PortalIcon name="check" /> Recorded, attributable actions</li>
          </ul>
        </div>
      </section>

      {/* 3 · Platform overview */}
      <section className="mkt-section mkt-section--pale" aria-labelledby="home-platform-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="home-platform-heading">More than device monitoring. Complete device operations.</h2>
          </div>
          <div className="mkt-card-grid mkt-card-grid--3">
            <article className="mkt-card">
              <p className="mkt-card-kicker">Manage</p>
              <h3>Centralized administration</h3>
              <p>Enroll devices to your account, organise the fleet list, and open any device’s full detail view.</p>
              <Link href="/platform/device-management" className="mkt-text-link">
                Device Management <PortalIcon name="arrow-right" />
              </Link>
            </article>
            <article className="mkt-card">
              <p className="mkt-card-kicker">Secure</p>
              <h3>Accounts, keys, and review</h3>
              <p>Scoped API keys, role-based visibility, reported device grants, and an audit log of actions.</p>
              <Link href="/platform/security-policies" className="mkt-text-link">
                Security Policies <PortalIcon name="arrow-right" />
              </Link>
            </article>
            <article className="mkt-card">
              <p className="mkt-card-kicker">Monitor</p>
              <h3>Status and location history</h3>
              <p>Live battery, network, and last-seen state, with the locations devices have saved.</p>
              <Link href="/platform/device-monitoring" className="mkt-text-link">
                Device Monitoring <PortalIcon name="arrow-right" />
              </Link>
            </article>
          </div>
        </div>
      </section>

      {/* 4 · Feature showcase */}
      <section className="mkt-section" aria-labelledby="home-features-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <p className="mkt-eyebrow">Platform</p>
            <h2 id="home-features-heading">Built around the work your fleet actually needs.</h2>
          </div>
          {SHOWCASE.map((row, i) => (
            <div className={`mkt-showcase-row${i % 2 === 1 ? ' mkt-showcase-row--flip' : ''}`} key={row.title}>
              <div className="mkt-showcase-copy">
                <h3>{row.title}</h3>
                <p>{row.text}</p>
                <ul className="mkt-checklist">
                  {row.points.map((p) => (
                    <li key={p}><PortalIcon name="check" /> {p}</li>
                  ))}
                </ul>
                <Link href={row.href} className="mkt-text-link">
                  {row.linkLabel} <PortalIcon name="arrow-right" />
                </Link>
              </div>
              <ProductMock variant={row.mock} />
            </div>
          ))}
        </div>
      </section>

      {/* 5 · How it works */}
      <section className="mkt-section mkt-section--pale" aria-labelledby="home-how-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="home-how-heading">From enrollment to everyday management.</h2>
          </div>
          <ol className="mkt-steps">
            <li>
              <span className="mkt-step-num">01</span>
              <div>
                <h3>Enroll your Android devices</h3>
                <p>Create an invite or accept a pairing claim from the console Enrollment page; the device joins your administrator account’s fleet.</p>
              </div>
            </li>
            <li>
              <span className="mkt-step-num">02</span>
              <div>
                <h3>Organise your fleet</h3>
                <p>Devices appear in one list with status, model, battery, and last-seen time, searchable by alias, model, or ID.</p>
              </div>
            </li>
            <li>
              <span className="mkt-step-num">03</span>
              <div>
                <h3>Configure settings and policies</h3>
                <p>Review reported device grants, set up scoped API keys in Settings, and decide who can read or command devices.</p>
              </div>
            </li>
            <li>
              <span className="mkt-step-num">04</span>
              <div>
                <h3>Monitor and manage daily</h3>
                <p>Work from the dashboard and device pages: check status, send supported commands, review locations and activity.</p>
              </div>
            </li>
          </ol>
        </div>
      </section>

      {/* 6 · Industry solutions */}
      <section className="mkt-section" aria-labelledby="home-solutions-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="home-solutions-heading">Built for the devices that power your business.</h2>
          </div>
          <div className="mkt-card-grid mkt-card-grid--4">
            <article className="mkt-card">
              <h3>Enterprise</h3>
              <p>Run the relay on your own server and let a small IT team operate the whole fleet from one console.</p>
              <Link href="/solutions/enterprise" className="mkt-text-link">Enterprise <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>Retail &amp; POS</h3>
              <p>Keep in-store phones visible with online state, battery, and a recorded command trail per device.</p>
              <Link href="/solutions/retail" className="mkt-text-link">Retail <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>Logistics</h3>
              <p>Last-seen status and saved location history for driver and warehouse phones, per device.</p>
              <Link href="/solutions/logistics" className="mkt-text-link">Logistics <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>Field Operations</h3>
              <p>Shared phones stay enrolled across shifts, with handset records organised by device, not by person.</p>
              <Link href="/solutions/field-operations" className="mkt-text-link">Field Operations <PortalIcon name="arrow-right" /></Link>
            </article>
          </div>
        </div>
      </section>

      {/* 7 · Developer ecosystem */}
      <section className="mkt-section mkt-section--pale" aria-labelledby="home-dev-heading">
        <div className="mkt-wrap mkt-two-col">
          <div>
            <p className="mkt-eyebrow">Developer ecosystem</p>
            <h2 id="home-dev-heading">Connect device management to your business systems.</h2>
            <p>
              Integrations use the same relay as the console, authenticated with scoped Bearer API
              keys. The current public API covers listing and inspecting devices, saved locations,
              command logs, the latest screen frame, and sending supported device commands.
            </p>
            <ul className="mkt-endpoint-chips" aria-label="Current public API endpoints">
              <li><code>GET /api/devices</code></li>
              <li><code>GET /api/devices/&#123;id&#125;</code></li>
              <li><code>POST /api/devices/&#123;id&#125;/command</code></li>
              <li><code>GET …/locations</code></li>
              <li><code>GET …/logs</code></li>
              <li><code>GET …/screen/latest</code></li>
            </ul>
            <div className="mkt-actions">
              <Link className="mkt-btn mkt-btn--primary" href="/docs">
                Explore API Documentation <PortalIcon name="arrow-right" />
              </Link>
            </div>
          </div>
          <div className="mkt-code-card" aria-label="Example PhoneLink API request">
            <div className="mkt-code-head">
              <span>Send a device command</span>
              <span className="http-method method-post">POST</span>
            </div>
            <code className="mkt-code-path">/api/devices/&#123;deviceId&#125;/command</code>
            <pre><code>{curlExample}</code></pre>
          </div>
        </div>
      </section>

      {/* 8 · Security and trust */}
      <section className="mkt-section" aria-labelledby="home-security-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="home-security-heading">Keep your business devices under control.</h2>
            <p>
              Control is concentrated where it belongs: administrator accounts, scoped keys, and
              recorded actions, so teams can operate devices without losing track of who did what.
            </p>
          </div>
          <div className="mkt-card-grid mkt-card-grid--4">
            <article className="mkt-card">
              <h3>Scoped access</h3>
              <p>API keys are read-only or command-scoped, expiring, and revocable from console Settings.</p>
            </article>
            <article className="mkt-card">
              <h3>Account boundaries</h3>
              <p>Administrators see the devices paired to their account, and keys never exceed their owner’s access.</p>
            </article>
            <article className="mkt-card">
              <h3>Audit trail</h3>
              <p>Console and API actions are attributed in per-device and server-wide logs.</p>
            </article>
            <article className="mkt-card">
              <h3>Private screen sharing</h3>
              <p>Negotiated mirror sessions use ephemeral ECDH P-256 keys and AES-256-GCM between phone and browser; the relay forwards ciphertext only.</p>
            </article>
          </div>
          <div className="mkt-proof-flow" aria-label="How encrypted mirroring works">
            <span className="mkt-proof-step">
              <span className="mkt-proof-node"><strong>Phone encrypts</strong><span>AES-256-GCM per frame/audio chunk</span></span>
              <PortalIcon name="arrow-right" className="mkt-proof-arrow" />
            </span>
            <span className="mkt-proof-step">
              <span className="mkt-proof-node"><strong>Relay forwards</strong><span>Ciphertext only, with no media key on the server</span></span>
              <PortalIcon name="arrow-right" className="mkt-proof-arrow" />
            </span>
            <span className="mkt-proof-step">
              <span className="mkt-proof-node"><strong>Browser decrypts</strong><span>ECDH-negotiated session key renders the live screen</span></span>
            </span>
          </div>
          <p className="mkt-section-footnote">
            <Link href="/security" className="mkt-text-link">
              Read the security overview <PortalIcon name="arrow-right" />
            </Link>
          </p>
        </div>
      </section>

      {/* 9 · Final conversion */}
      <CtaBand
        heading="Ready to take control of your device fleet?"
        text="Discover how PhoneLink can simplify Android device management across your organisation."
      />
    </div>
  );
}
