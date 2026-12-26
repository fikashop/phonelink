'use client';

import React, { useMemo, useState } from 'react';

// Platform changelog data. Append new releases at the TOP of RELEASES
// (newest first). Tags drive the filter chips; keep bullets user-facing:
// what changed and why it matters, not commit hashes.

type ReleaseTag = 'Relay/API' | 'Console' | 'Agent' | 'Admin App' | 'CLI' | 'Ops';

interface Release {
  id: string;
  date: string;
  title: string;
  tags: ReleaseTag[];
  changes: string[];
}

const RELEASES: Release[] = [
  {
    id: '2026-12-26-platform-operations',
    date: 'Dec 26, 2026',
    title: 'Platform operations: Redis cache, batch queries, admin H.264',
    tags: ['Relay/API', 'Console', 'Agent', 'Admin App', 'Ops'],
    changes: [
      'Optional Redis cache for hot reads (auth users, latest locations) and rate-limit counters; PostgreSQL remains the source of truth and the relay fails open to the database if Redis is unavailable.',
      'List endpoints (devices, deployments, app library) now use batch queries — a constant few queries regardless of fleet size.',
      'Device Owner QR provisioning re-enabled alongside ADB provisioning, with a QR generator on the console Enroll page.',
      'Agent 2.2.3: location permissions are granted silently by Device Owner at provisioning, and the home screen shows an “Allow PhoneLink to access” card for anything still missing (accessibility, battery, …).',
      'Admin app 2.2.0 adds native H.264 mirroring (E2E-encrypted, MediaCodec decode) with automatic JPEG fallback; 2.2.1 fixes a crash when starting a mirror.',
      'Audit fixes: orphan-APK sweep no longer deletes freshly uploaded blobs; token revocation after password change is exact to the millisecond.',
      'Load and Redis-failover test scripts added (backend/scripts/).',
    ],
  },
  {
    id: '2026-12-25-postgresql',
    date: 'Dec 25, 2026',
    title: 'PostgreSQL migration (dual-mode)',
    tags: ['Relay/API', 'Ops'],
    changes: [
      'The relay now runs on PostgreSQL in production via PHONELINK_DATABASE_URL; SQLite remains the default for local development and tests.',
      'One-off migration script (backend/scripts/migrate-sqlite-to-pg.js) copies all tables with row-count verification.',
      'Nightly backups use pg_dump when PostgreSQL is configured.',
    ],
  },
  {
    id: '2026-12-25-app-repository',
    date: 'Dec 25, 2026',
    title: 'App Repository, deployments, and per-account libraries',
    tags: ['Relay/API', 'Console', 'Agent', 'CLI'],
    changes: [
      'App Repository: per-account APK libraries with immutable versions, SHA-256-addressed blobs, and metadata read from the APK.',
      'Deployment engine: install/update/uninstall jobs with live progress, cancel/retry, scheduling, and an installed-apps view.',
      'Publish targets: only the Top Admin can publish platform-wide or to selected administrators; regular admins publish to their own library only.',
      'Agent gains app inventory, app_install / app_uninstall (silent on Device Owner, user-confirmed otherwise), and open_app direct launches (2.2.1 signer-verified self-update).',
      'CLI gains `push` (publish APKs from the terminal) and `open-app`.',
      'Security hardening from audit: scoped download tokens bound to device+version, JWT revocation on password change, dispatch concurrency capped at 5, foreign-key enforcement.',
    ],
  },
  {
    id: '2026-12-24-developer-platform',
    date: 'Dec 24, 2026',
    title: 'Developer platform: API keys, console portal, marketing site',
    tags: ['Relay/API', 'Console', 'CLI', 'Ops'],
    changes: [
      'Developer API keys with read/command scopes and a safe command policy (destructive/policy commands blocked for keys).',
      'Interactive /docs with OpenAPI spec, live request builder, command catalog, and CLI reference.',
      'Console admin portal moved under /console with login session routing; public marketing site at /.',
      'Contact endpoint for the marketing site.',
    ],
  },
  {
    id: '2026-12-22-mirror-wave',
    date: 'Dec 22, 2026',
    title: 'Mirroring wave: E2E binary streaming + H.264',
    tags: ['Relay/API', 'Console', 'Agent', 'Ops'],
    changes: [
      'Screen mirroring over E2E-encrypted binary WebSocket framing with adaptive quality/fps under network pressure.',
      'H.264 hardware encode on the agent with WebCodecs decode in the console; automatic JPEG fallback.',
      'Console rebuilt as a classified, routed Next.js app with an E2E mirror page.',
      'Production deployment system: Caddy + PM2 on the VPS with a documented runbook.',
      'Admin app: professional email/password login against the production server.',
      'Client app connects to phonelink.fikashop.app automatically; secret-code fallback and bundled CA trust.',
    ],
  },
  {
    id: '2026-12-06-foundation',
    date: 'Dec 6, 2026',
    title: 'Foundation: device control, locations, provisioning',
    tags: ['Relay/API', 'Agent', 'CLI'],
    changes: [
      'Remote device commands: lock/unlock, PIN/password rules, wipe with admin-password confirmation, ring/vibrate, volume, clipboard, toasts.',
      'Location reporting with history and Device Owner location control; CLI locate modes.',
      'Accessibility-based touch/typing automation and full-screen admin mirror v1.',
      'Versioned client APK publishing pinned into provisioning QR payloads.',
    ],
  },
];

const FILTERS: Array<{ id: ReleaseTag | 'All'; label: string }> = [
  { id: 'All', label: 'All' },
  { id: 'Relay/API', label: 'Relay/API' },
  { id: 'Console', label: 'Console' },
  { id: 'Agent', label: 'Agent' },
  { id: 'Admin App', label: 'Admin App' },
  { id: 'CLI', label: 'CLI' },
  { id: 'Ops', label: 'Ops' },
];

export default function Changelog() {
  const [filter, setFilter] = useState<ReleaseTag | 'All'>('All');

  const visible = useMemo(
    () => (filter === 'All' ? RELEASES : RELEASES.filter((r) => r.tags.includes(filter))),
    [filter],
  );

  return (
    <section className="docs-static-page">
      <h1>Changelog</h1>
      <p className="docs-description">
        A record of published changes across the PhoneLink platform — relay &amp; API, web console,
        Android agent, admin app, CLI, and operations. Newest releases first.
      </p>

      <div className="cli-toc" role="tablist" aria-label="Filter changelog by component">
        {FILTERS.map((f) => (
          <a
            key={f.id}
            href={`#${RELEASES[0].id}`}
            role="tab"
            aria-selected={filter === f.id}
            className={filter === f.id ? 'active' : undefined}
            onClick={(e) => {
              e.preventDefault();
              setFilter(f.id);
            }}
          >
            {f.label}
          </a>
        ))}
      </div>

      {visible.map((release) => (
        <section key={release.id} id={release.id} className="docs-reference-section">
          <h2>
            {release.title}
          </h2>
          <p className="docs-description" style={{ marginTop: -6 }}>
            {release.date}
            {' · '}
            {release.tags.join(' · ')}
          </p>
          <ul>
            {release.changes.map((change) => (
              <li key={change.slice(0, 48)}>{change}</li>
            ))}
          </ul>
        </section>
      ))}

      {visible.length === 0 ? (
        <p className="docs-description">No releases tagged {filter} yet.</p>
      ) : null}
    </section>
  );
}
