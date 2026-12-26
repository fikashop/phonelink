'use client';

import React, { useMemo, useState } from 'react';
import PortalIcon from '@/components/PortalIcon';

// Platform changelog, organized by version per surface (like Antigravity's
// changelog): the newest entry of each surface carries a "Latest" pill.
// Add new releases at the top of their surface's run in ENTRIES (the list
// is kept newest-first overall). Relay & Console is unversioned, so its
// entries are date-headed. Keep bullets user-facing.

type Surface = 'Agent' | 'Admin App' | 'CLI' | 'Relay & Console';

interface Release {
  id: string;
  surface: Surface;
  version?: string;
  date: string;
  title: string;
  summary: string;
  changes: string[];
}

const ENTRIES: Release[] = [
  // ── Agent (Android) ──────────────────────────────────────────────────
  {
    id: 'agent-2.2.3',
    surface: 'Agent',
    version: '2.2.3',
    date: 'Dec 26, 2026',
    title: 'Silent location grants + permission card',
    summary: 'Location is granted silently by Device Owner at provisioning; anything still missing is prompted in-app.',
    changes: [
      'Foreground + background location granted via Device Policy Manager during provisioning and on service start.',
      'Home screen shows an “Allow PhoneLink to access” card listing missing grants (accessibility, battery, …) with one-tap actions.',
    ],
  },
  {
    id: 'agent-2.2.2',
    surface: 'Agent',
    version: '2.2.2',
    date: 'Dec 25, 2026',
    title: 'Exact frame hashing for mirroring',
    summary: 'Duplicate-frame detection now hashes every pixel — small on-screen changes can no longer be missed.',
    changes: [
      'Full-frame row-stride-aware hash replaces the ~1,024-byte sampled hash that could miss touch ripples and carets.',
      'Frames dropped by the send queue are retried instead of being marked as sent.',
    ],
  },
  {
    id: 'agent-2.2.1',
    surface: 'Agent',
    version: '2.2.1',
    date: 'Dec 25, 2026',
    title: 'Signer-verified self-update',
    summary: 'The agent can update itself in place from the App Repository.',
    changes: [
      'Self-update installs are accepted when the new APK’s signer matches the current one.',
    ],
  },
  {
    id: 'agent-2.2.0',
    surface: 'Agent',
    version: '2.2.0',
    date: 'Dec 25, 2026',
    title: 'open_app command',
    summary: 'Launch installed apps directly by package name — no app chooser.',
    changes: [
      'New `open_app` command resolves the app’s launcher intent and brings it to the foreground.',
    ],
  },
  {
    id: 'agent-2.1.x',
    surface: 'Agent',
    version: '2.1.x',
    date: 'Dec 6–22, 2026',
    title: 'Foundation & encrypted mirroring',
    summary: 'Core device control, location tracking, and encrypted H.264 screen streaming.',
    changes: [
      'Remote commands: lock/unlock, PIN rules, wipe safeguards, ring, volume, clipboard, toasts.',
      'Location reporting with history and Device Owner location control.',
      'Accessibility lock fixes and install/uninstall policy controls.',
      'E2E-encrypted binary screen streaming with adaptive quality, then H.264 hardware encode.',
    ],
  },
  // ── Admin App ────────────────────────────────────────────────────────
  {
    id: 'admin-2.2.1',
    surface: 'Admin App',
    version: '2.2.1',
    date: 'Dec 26, 2026',
    title: 'Mirror crash fix',
    summary: 'Fixes the app closing when starting an H.264 mirror.',
    changes: [
      'Corrects the native view-manager registration name used by the mirror view.',
      'Hardens decoder/surface teardown ordering.',
    ],
  },
  {
    id: 'admin-2.2.0',
    surface: 'Admin App',
    version: '2.2.0',
    date: 'Dec 26, 2026',
    title: 'Native H.264 mirroring',
    summary: 'Watch device screens in H.264, end-to-end encrypted — with automatic JPEG fallback.',
    changes: [
      'Native MediaCodec decode pipeline with the same ECDH/HKDF/AES-GCM E2E session as the web console.',
      'Fullscreen touch/swipe control preserved in both modes.',
    ],
  },
  {
    id: 'admin-2.1.x',
    surface: 'Admin App',
    version: '2.1.x',
    date: 'Dec 6–22, 2026',
    title: 'Login & fleet management',
    summary: 'Email/password login against the production server and core fleet screens.',
    changes: [
      'Professional login screen fixed to the production server.',
      'Device list/detail with files, location, mirror (JPEG), and security tabs.',
      'Login contrast and header clipping fixes.',
    ],
  },
  // ── CLI ──────────────────────────────────────────────────────────────
  {
    id: 'cli-2.7.1',
    surface: 'CLI',
    version: '2.7.1',
    date: 'Dec 25, 2026',
    title: 'screen open targets the mirror page',
    summary: '`phonelink screen open` now opens the selected device’s console mirror page.',
    changes: [
      'Adds --web-port / PHONELINK_WEB_PORT for split relay/console setups.',
    ],
  },
  {
    id: 'cli-2.7.0',
    surface: 'CLI',
    version: '2.7.0',
    date: 'Dec 25, 2026',
    title: 'push: publish apps from the terminal',
    summary: 'Upload APKs straight to your App Library with `phonelink push`.',
    changes: [
      'Reads package/version from the APK; supports Top Admin platform/shared publish targets.',
    ],
  },
  {
    id: 'cli-2.6.0',
    surface: 'CLI',
    version: '2.6.0',
    date: 'Dec 25, 2026',
    title: 'open-app command',
    summary: '`phonelink open-app <package>` launches an installed app directly.',
    changes: [
      'Uses the agent’s open_app command (no chooser).',
    ],
  },
  {
    id: 'cli-2.5.x',
    surface: 'CLI',
    version: '2.5.x',
    date: 'Dec 22, 2026',
    title: 'HTTPS production default & mirror support',
    summary: 'Defaults to phonelink.fikashop.app over TLS, with screen-session commands.',
    changes: [
      'Production host/TLS defaults and saved-session host reuse.',
      'Screen open/start/status/screenshot/resolution/fps/quality commands.',
    ],
  },
  // ── Relay & Console (unversioned — date-headed) ──────────────────────
  {
    id: 'relay-2026-12-26-ops',
    surface: 'Relay & Console',
    date: 'Dec 26, 2026',
    title: 'Redis cache, batch queries & QR provisioning',
    summary: 'Faster list endpoints, an optional Redis cache, and factory-reset QR enrollment beside ADB.',
    changes: [
      'Optional Redis cache (auth users, latest locations, rate limits) — PostgreSQL stays the source of truth; fully fail-open.',
      'Batch queries for device/deployment/app lists: a constant few queries at any fleet size.',
      'Device Owner QR provisioning re-enabled with a console QR generator (ADB provisioning retained).',
      'Audit fixes: orphan-APK sweep grace period; exact-millisecond token revocation.',
    ],
  },
  {
    id: 'relay-2026-12-25-postgresql',
    surface: 'Relay & Console',
    date: 'Dec 25, 2026',
    title: 'PostgreSQL migration',
    summary: 'Production database moved to PostgreSQL, dual-mode with SQLite for local development.',
    changes: [
      'PHONELINK_DATABASE_URL switches storage to PostgreSQL; verified data migration with row-count checks.',
      'Nightly backups move to pg_dump.',
    ],
  },
  {
    id: 'relay-2026-12-25-app-repository',
    surface: 'Relay & Console',
    date: 'Dec 25, 2026',
    title: 'App Repository & deployment engine',
    summary: 'Per-account APK libraries, scheduled deployments with live progress, and Top Admin publish targets.',
    changes: [
      'APK library with immutable versions and SHA-256 blob storage.',
      'Deployment jobs: dispatch, progress rollup, cancel/retry, scheduling, stale-target recovery.',
      'Scoped download tokens bound to device + version; dispatch concurrency capped at 5.',
    ],
  },
  {
    id: 'relay-2026-12-24-developer-platform',
    surface: 'Relay & Console',
    date: 'Dec 24, 2026',
    title: 'Developer platform launch',
    summary: 'API keys with scopes, interactive docs, and the /console portal + marketing site.',
    changes: [
      'Developer API keys (read/command scopes) with a safe command policy.',
      'Interactive /docs: OpenAPI spec, live request builder, command catalog, CLI reference.',
      'Console portal under /console; public marketing site and contact endpoint.',
    ],
  },
  {
    id: 'relay-2026-12-22-production-launch',
    surface: 'Relay & Console',
    date: 'Dec 22, 2026',
    title: 'Production launch',
    summary: 'Rebuilt console, encrypted mirror relay, and Caddy/PM2 production deployment.',
    changes: [
      'Next.js console with classified routed pages and an E2E mirror page (H.264 in the browser).',
      'Caddy + PM2 production deployment with a documented runbook.',
      'E2E screen relay with binary framing and adaptive quality.',
    ],
  },
];

const TABS: Array<{ id: Surface | 'All'; label: string }> = [
  { id: 'All', label: 'All surfaces' },
  { id: 'Agent', label: 'Agent' },
  { id: 'Admin App', label: 'Admin App' },
  { id: 'CLI', label: 'CLI' },
  { id: 'Relay & Console', label: 'Relay & Console' },
];

export default function Changelog() {
  const [tab, setTab] = useState<Surface | 'All'>('All');
  // Latest entry (per current view) starts expanded; the rest are one click away.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([ENTRIES[0].id]));

  const visible = useMemo(
    () => (tab === 'All' ? ENTRIES : ENTRIES.filter((r) => r.surface === tab)),
    [tab],
  );

  const latestIds = useMemo(() => {
    const seen = new Set<Surface>();
    const latest = new Set<string>();
    for (const entry of ENTRIES) {
      if (!seen.has(entry.surface)) {
        seen.add(entry.surface);
        latest.add(entry.id);
      }
    }
    return latest;
  }, []);

  const allExpanded = visible.length > 0 && visible.every((r) => expanded.has(r.id));

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setExpanded(allExpanded ? new Set<string>() : new Set(visible.map((r) => r.id)));

  return (
    <section className="docs-static-page">
      <h1>Changelog</h1>
      <p className="docs-description">
        New features, improvements, and fixes across the PhoneLink platform — by surface and
        version. Expand an entry to read its details.
      </p>

      <div className="cli-toc" role="tablist" aria-label="Filter changelog by surface">
        {TABS.map((t) => (
          <a
            key={t.id}
            href={`#${ENTRIES[0].id}`}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'active' : undefined}
            onClick={(e) => {
              e.preventDefault();
              setTab(t.id);
            }}
          >
            {t.label}
          </a>
        ))}
        <button type="button" className="cli-toc-toggle" onClick={toggleAll}>
          {allExpanded ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      {visible.map((release) => {
        const open = expanded.has(release.id);
        const isLatest = latestIds.has(release.id);
        return (
          <section key={release.id} id={release.id} className="docs-reference-section changelog-section">
            <button
              type="button"
              className="changelog-head"
              aria-expanded={open}
              onClick={() => toggle(release.id)}
            >
              <span className={`changelog-chevron${open ? ' is-open' : ''}`}>
                <PortalIcon name="chevron" />
              </span>
              <span className="changelog-head-text">
                <span className="changelog-title-row">
                  {release.version ? (
                    <span className="changelog-version">
                      {release.surface} {release.version}
                    </span>
                  ) : (
                    <span className="changelog-version">{release.surface}</span>
                  )}
                  <strong>{release.title}</strong>
                  {isLatest ? <span className="changelog-latest">Latest</span> : null}
                  <span className="changelog-date">{release.date}</span>
                </span>
                <span className="changelog-summary">{release.summary}</span>
              </span>
              <span className="changelog-count">{release.changes.length} changes</span>
            </button>
            {open ? (
              <ul className="changelog-list">
                {release.changes.map((change) => (
                  <li key={change.slice(0, 48)}>{change}</li>
                ))}
              </ul>
            ) : null}
          </section>
        );
      })}

      {visible.length === 0 ? (
        <p className="docs-description">No releases for this surface yet.</p>
      ) : null}
    </section>
  );
}
