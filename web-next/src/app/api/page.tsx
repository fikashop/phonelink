'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import DeveloperNav from '@/components/DeveloperNav';
import PortalIcon from '@/components/PortalIcon';
import { apiOrigin } from '@/lib/api';

type ApiInfo = {
  version?: number;
  dashboard?: string;
  scheme?: string;
};

export default function ApiEntryPage() {
  const [baseUrl, setBaseUrl] = useState('');
  const [info, setInfo] = useState<ApiInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const origin = apiOrigin();
    setBaseUrl(origin);
    fetch(`${origin}/api/info`, { headers: { Accept: 'application/json' }, credentials: 'omit' })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        setInfo(body);
      })
      .catch((err: Error) => setError(err.message || 'Could not load relay information'))
      .finally(() => setLoading(false));
  }, []);

  const copyBase = async () => {
    if (!baseUrl) return;
    try {
      await navigator.clipboard.writeText(baseUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Clipboard access is unavailable. Select and copy the base URL.');
    }
  };

  return (
    <div className="portal-page api-entry-page">
      <DeveloperNav active="api" />
      <main className="api-entry-main">
        <div className="api-entry-heading">
          <div className="api-entry-symbol" aria-hidden="true">/</div>
          <div>
            <h1>API entry point</h1>
            <p>Use the existing HTTP routes to access devices managed by your PhoneLink account.</p>
          </div>
        </div>

        <section className="api-base-panel" aria-labelledby="api-base-heading">
          <div className="api-base-panel-copy">
            <span className="api-panel-label">Base URL</span>
            <h2 id="api-base-heading">Your PhoneLink relay</h2>
            <p>Requests use this origin. The API major version is reported by the public info endpoint; paths are not prefixed with a version.</p>
          </div>
          <div className="api-base-value-row">
            <code>{baseUrl || 'Loading relay URL…'}</code>
            <button type="button" className="api-copy-button" onClick={() => void copyBase()} disabled={!baseUrl}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </section>

        <div className="api-entry-grid">
          <section className="api-entry-section">
            <div className="api-entry-section-heading">
              <span className="api-entry-index">INFO</span>
              <div><h2>Relay information</h2><p>Public metadata from the existing endpoint.</p></div>
            </div>
            {loading ? (
              <div className="api-info-state" role="status"><span className="state-pulse" />Checking relay information…</div>
            ) : error ? (
              <div className="api-info-state error" role="alert">
                <strong>Could not reach the API info endpoint.</strong>
                <span>{error}</span>
              </div>
            ) : (
              <dl className="api-info-list">
                <div><dt>API major version</dt><dd>{info?.version ?? '—'}</dd></div>
                <div><dt>Request scheme</dt><dd>{info?.scheme || '—'}</dd></div>
                <div><dt>Dashboard</dt><dd>{info?.dashboard || baseUrl}</dd></div>
                <div><dt>API prefix</dt><dd><code>/api/…</code></dd></div>
              </dl>
            )}
            <p className="api-entry-caption">
              This page reads <code>GET /api/info</code>. It is metadata, not a device-health or availability guarantee.
            </p>
          </section>

          <section className="api-entry-section auth-entry-section">
            <div className="api-entry-section-heading">
              <span className="api-entry-index">AUTH</span>
              <div><h2>Authentication</h2><p>Send your key as a Bearer credential.</p></div>
            </div>
            <div className="api-auth-line"><code>Authorization</code><span>:</span><code>Bearer $TOKEN</code></div>
            <p>Generate and revoke keys from the authenticated console under Settings, in Developer API Keys. The secret is shown once when created.</p>
            <Link href="/settings" className="api-entry-link">Manage API keys in Settings <PortalIcon name="arrow-right" /></Link>
            <Link href="/developers" className="api-entry-link">Read the developer overview <PortalIcon name="arrow-right" /></Link>
          </section>
        </div>

        <section className="api-route-index">
          <div className="api-entry-section-heading">
            <span className="api-entry-index">REF</span>
            <div><h2>Browse the reference</h2><p>Implemented routes and request contracts only.</p></div>
          </div>
          <div className="api-route-list">
            <Link href="/docs?operation=listDevices"><span className="http-method method-get">GET</span><code>/api/devices</code><span>List devices</span><PortalIcon name="external" /></Link>
            <Link href="/docs?operation=getDevice"><span className="http-method method-get">GET</span><code>/api/devices/{'{deviceId}'}</code><span>Get a device</span><PortalIcon name="external" /></Link>
            <Link href="/docs?operation=sendDeviceCommand"><span className="http-method method-post">POST</span><code>/api/devices/{'{deviceId}'}/command</code><span>Send a command</span><PortalIcon name="external" /></Link>
          </div>
          <div className="api-entry-actions">
            <Link className="portal-button portal-button-primary" href="/docs">Open interactive API reference <PortalIcon name="arrow-right" /></Link>
            <a className="portal-button portal-button-quiet" href="/openapi.json" target="_blank" rel="noreferrer">Download OpenAPI JSON</a>
          </div>
        </section>
      </main>
      <footer className="portal-footer">
        <span>PhoneLink Developer API</span>
        <span>{loading ? 'Relay info pending' : error ? 'Relay info unavailable' : `API major version ${info?.version ?? '—'}`}</span>
        <Link href="/docs">Documentation <PortalIcon name="external" /></Link>
      </footer>
    </div>
  );
}
