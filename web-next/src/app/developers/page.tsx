import Link from 'next/link';
import DeveloperNav from '@/components/DeveloperNav';
import PortalIcon from '@/components/PortalIcon';

export const metadata = {
  title: 'PhoneLink Developer API',
  description: 'Integrate your systems with Android devices managed in PhoneLink.',
};

const curlExample = `curl -s -X POST "$BASE/api/devices/$DEVICE_ID/command" \\
  -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '{"cmd":"ring","timeoutMs":15000}' | jq .`;

export default function DevelopersPage() {
  return (
    <div className="portal-page">
      <DeveloperNav active="developers" />
      <main>
        <section className="developer-hero">
          <div className="developer-hero-copy">
            <h1>Connect your systems to the devices you manage.</h1>
            <p className="developer-lede">
              Read your PhoneLink fleet and send supported commands from your own services using
              scoped Bearer API keys.
            </p>
            <div className="portal-actions">
              <Link className="portal-button portal-button-primary" href="/docs">
                Explore the API reference <PortalIcon name="arrow-right" />
              </Link>
              <Link className="portal-button portal-button-quiet" href="/settings">
                Manage API keys
              </Link>
            </div>
            <p className="developer-note">
              API requests use the same server as your PhoneLink console. There is no separate API
              hostname or `/v2` path prefix.
            </p>
          </div>

          <div className="developer-example" aria-label="Example PhoneLink API request">
            <div className="developer-example-head">
              <span className="developer-example-title">A real command request</span>
              <span className="http-method method-post">POST</span>
            </div>
            <div className="developer-example-path">/api/devices/{'{deviceId}'}/command</div>
            <pre><code>{curlExample}</code></pre>
            <div className="developer-example-result">
              <span className="result-dot" aria-hidden="true" />
              <span>200</span>
              <code>{'{ "ok": true, "cmd": "ring", "data": { "result": "ringing" } }'}</code>
            </div>
          </div>
        </section>

        <section className="developer-section">
          <div className="developer-section-heading">
            <div>
              <h2>Start with a key, then make a request.</h2>
              <p>Keys belong to a PhoneLink administrator and inherit that administrator’s device access.</p>
            </div>
          </div>
          <ol className="integration-steps">
            <li>
              <span className="step-marker">01</span>
              <div><h3>Create a key</h3><p>Sign in, open Settings, then Developer API Keys; name the key, choose its scope and expiry, then copy its secret once.</p></div>
            </li>
            <li>
              <span className="step-marker">02</span>
              <div><h3>Choose a permission</h3><p><code>devices:read</code> reads fleet data. <code>devices:command</code> also permits the commands marked key-allowed in the reference.</p></div>
            </li>
            <li>
              <span className="step-marker">03</span>
              <div><h3>Call the relay over HTTPS</h3><p>Set <code>BASE</code>, <code>DEVICE_ID</code>, and <code>TOKEN</code> in your service environment. Send the key only in the Authorization header.</p></div>
            </li>
          </ol>
        </section>

        <section className="developer-section developer-capabilities">
          <div className="developer-section-heading">
            <div>
              <h2>Available in the current API</h2>
              <p>These are implemented HTTP routes and commands, not roadmap promises.</p>
            </div>
            <Link href="/docs" className="portal-text-link">Browse endpoint reference <PortalIcon name="arrow-right" /></Link>
          </div>
          <div className="capability-table-wrap">
            <table className="capability-table">
              <thead><tr><th>Operation</th><th>Permission</th><th>What it returns or does</th></tr></thead>
              <tbody>
                <tr><td><span className="capability-operation"><span className="http-method method-get">GET</span><code>/api/devices</code></span></td><td><code>devices:read</code></td><td>Visible devices and reported status snapshots.</td></tr>
                <tr><td><span className="capability-operation"><span className="http-method method-get">GET</span><code>/api/devices/{'{id}'}</code></span></td><td><code>devices:read</code></td><td>Device details, recent saved locations, policy, and command logs.</td></tr>
                <tr><td><span className="capability-operation"><span className="http-method method-get">GET</span><code>/api/devices/{'{id}'}/locations</code></span></td><td><code>devices:read</code></td><td>Recent saved location history.</td></tr>
                <tr><td><span className="capability-operation"><span className="http-method method-get">GET</span><code>/api/devices/{'{id}'}/logs</code></span></td><td><code>devices:read</code></td><td>Recent command audit entries with sensitive arguments redacted.</td></tr>
                <tr><td><span className="capability-operation"><span className="http-method method-post">POST</span><code>/api/devices/{'{id}'}/command</code></span></td><td><code>devices:command</code></td><td>Dispatch an allowed command and receive the device result.</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="developer-section permissions-section">
          <div className="developer-section-heading">
            <div>
              <h2>Permission boundaries are explicit.</h2>
              <p>Keys are scoped and revocable. Administrator keys are limited to that account’s devices; Top Admin keys can access the server fleet.</p>
            </div>
          </div>
          <div className="permission-columns">
            <div className="permission-block">
              <div className="permission-block-title"><span className="scope-dot read-dot" />Read-only</div>
              <code>devices:read</code>
              <p>List devices, inspect device details, read locations and logs, and retrieve the legacy cached screen frame when available.</p>
            </div>
            <div className="permission-block">
              <div className="permission-block-title"><span className="scope-dot command-dot" />Read + commands</div>
              <code>devices:command</code>
              <p>Includes read access and commands allowed for API keys, such as ring, ping, battery, locate, and selected device interactions.</p>
            </div>
          </div>
          <div className="security-callout">
            <span className="security-callout-icon" aria-hidden="true">i</span>
            <p>
              API keys cannot wipe devices, change PINs or password policy, unlock devices, reboot,
              shut down, change location policy, or read/write device files and clipboard content.
              Command keys are limited to 120 requests per minute by default; the relay returns
              <code> 429</code> with <code>Retry-After</code> when the limit is reached.
            </p>
          </div>
        </section>

        <section className="developer-bottom-cta">
          <div>
            <h2>Build against the contract, not guesses.</h2>
            <p>Inspect real request fields, response shapes, scopes, and command limits in the interactive reference.</p>
          </div>
          <Link className="portal-button portal-button-primary" href="/docs">
            Open API reference <PortalIcon name="arrow-right" />
          </Link>
        </section>
      </main>
      <footer className="portal-footer">
        <span>PhoneLink Developer API</span>
        <span>Device management through your PhoneLink relay.</span>
        <Link href="/api">API entry <PortalIcon name="external" /></Link>
      </footer>
    </div>
  );
}
