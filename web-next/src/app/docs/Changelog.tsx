'use client';

import React, { useMemo, useState } from 'react';
import PortalIcon from '@/components/PortalIcon';

// Platform changelog following Keep a Changelog (https://keepachangelog.com):
// newest first, one entry per version, changes grouped by type
// (Added / Changed / Deprecated / Removed / Fixed / Security), ISO dates.
// New work goes under "Unreleased" first, then moves into a versioned
// entry at release time. Add new releases at the top of ENTRIES.

type Surface = 'Agent' | 'Admin App' | 'CLI' | 'Relay & Console';
type ChangeType = 'Added' | 'Changed' | 'Deprecated' | 'Removed' | 'Fixed' | 'Security';

interface Release {
  id: string;
  surface: Surface;
  version?: string;
  date: string;
  title: string;
  summary: string;
  sections: Partial<Record<ChangeType, string[]>>;
}

const SECTION_ORDER: ChangeType[] = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'];

const ENTRIES: Release[] = [
  // ── Agent (Android) ──────────────────────────────────────────────────
  {
    id: 'agent-2.2.3',
    surface: 'Agent',
    version: '2.2.3',
    date: '2026-12-26',
    title: 'Silent location grants + permission card',
    summary: 'Location is granted silently by Device Owner at provisioning; anything still missing is prompted in-app.',
    sections: {
      Added: [
        '“Allow PhoneLink to access” card on the home screen listing missing grants (accessibility, battery, …) with one-tap actions.',
      ],
      Changed: [
        'Foreground + background location are now granted via Device Policy Manager during provisioning and on service start, instead of prompting.',
      ],
    },
  },
  {
    id: 'agent-2.2.2',
    surface: 'Agent',
    version: '2.2.2',
    date: '2026-12-25',
    title: 'Exact frame hashing for mirroring',
    summary: 'Duplicate-frame detection now hashes every pixel — small on-screen changes can no longer be missed.',
    sections: {
      Fixed: [
        'Mirror could look frozen while touching: the sampled frame hash missed small pixel changes (ripples, carets, badges).',
        'Frames dropped by the send queue were recorded as sent and never retried.',
      ],
    },
  },
  {
    id: 'agent-2.2.1',
    surface: 'Agent',
    version: '2.2.1',
    date: '2026-12-25',
    title: 'Signer-verified self-update',
    summary: 'The agent can update itself in place from the App Repository.',
    sections: {
      Added: [
        'Self-update installs are accepted when the new APK’s signer matches the current one.',
      ],
    },
  },
  {
    id: 'agent-2.2.0',
    surface: 'Agent',
    version: '2.2.0',
    date: '2026-12-25',
    title: 'open_app command',
    summary: 'Launch installed apps directly by package name — no app chooser.',
    sections: {
      Added: [
        'New `open_app` command resolves the app’s launcher intent and brings it to the foreground.',
      ],
    },
  },
  {
    id: 'agent-2.1.x',
    surface: 'Agent',
    version: '2.1.x',
    date: '2026-12-06 – 2026-12-22',
    title: 'Foundation & encrypted mirroring',
    summary: 'Core device control, location tracking, and encrypted H.264 screen streaming.',
    sections: {
      Added: [
        'Remote commands: lock/unlock, PIN rules, wipe safeguards, ring, volume, clipboard, toasts.',
        'Location reporting with history and Device Owner location control.',
        'Accessibility-based touch/typing automation.',
        'E2E-encrypted binary screen streaming with adaptive quality, then H.264 hardware encode.',
      ],
      Fixed: [
        'Accessibility lock behavior and install/uninstall policy controls.',
      ],
    },
  },
  // ── Admin App ────────────────────────────────────────────────────────
  {
    id: 'admin-2.2.1',
    surface: 'Admin App',
    version: '2.2.1',
    date: '2026-12-26',
    title: 'Mirror crash fix',
    summary: 'Fixes the app closing when starting an H.264 mirror.',
    sections: {
      Fixed: [
        'Crash on Start Mirror caused by a mismatched native view-manager registration name.',
        'Decoder/surface teardown ordering hardened.',
      ],
    },
  },
  {
    id: 'admin-2.2.0',
    surface: 'Admin App',
    version: '2.2.0',
    date: '2026-12-26',
    title: 'Native H.264 mirroring',
    summary: 'Watch device screens in H.264, end-to-end encrypted — with automatic JPEG fallback.',
    sections: {
      Added: [
        'Native MediaCodec decode pipeline with the same ECDH/HKDF/AES-GCM E2E session as the web console.',
        'Automatic fallback to the JPEG mirror when native decode is unavailable or fails.',
      ],
    },
  },
  {
    id: 'admin-2.1.x',
    surface: 'Admin App',
    version: '2.1.x',
    date: '2026-12-06 – 2026-12-22',
    title: 'Login & fleet management',
    summary: 'Email/password login against the production server and core fleet screens.',
    sections: {
      Added: [
        'Professional login screen fixed to the production server.',
        'Device list/detail with files, location, mirror (JPEG), and security tabs.',
      ],
      Fixed: [
        'Login contrast and header clipping.',
      ],
    },
  },
  // ── CLI ──────────────────────────────────────────────────────────────
  {
    id: 'cli-2.7.1',
    surface: 'CLI',
    version: '2.7.1',
    date: '2026-12-25',
    title: 'screen open targets the mirror page',
    summary: '`phonelink screen open` now opens the selected device’s console mirror page.',
    sections: {
      Added: [
        '--web-port flag (and PHONELINK_WEB_PORT) for split relay/console setups.',
      ],
      Changed: [
        '`screen open` targets /console/devices/<id>/mirror instead of the retired legacy route.',
      ],
    },
  },
  {
    id: 'cli-2.7.0',
    surface: 'CLI',
    version: '2.7.0',
    date: '2026-12-25',
    title: 'push: publish apps from the terminal',
    summary: 'Upload APKs straight to your App Library with `phonelink push`.',
    sections: {
      Added: [
        '`phonelink push` uploads an APK with package/version read from the file; Top Admins can target platform/shared audiences.',
      ],
    },
  },
  {
    id: 'cli-2.6.0',
    surface: 'CLI',
    version: '2.6.0',
    date: '2026-12-25',
    title: 'open-app command',
    summary: '`phonelink open-app <package>` launches an installed app directly.',
    sections: {
      Added: [
        '`open-app` command backed by the agent’s open_app (no chooser).',
      ],
    },
  },
  {
    id: 'cli-2.5.x',
    surface: 'CLI',
    version: '2.5.x',
    date: '2026-12-22',
    title: 'HTTPS production default & mirror support',
    summary: 'Defaults to phonelink.fikashop.app over TLS, with screen-session commands.',
    sections: {
      Added: [
        'Screen open/start/status/screenshot/resolution/fps/quality commands.',
      ],
      Changed: [
        'Default host is now phonelink.fikashop.app over HTTPS; saved sessions reuse their server.',
      ],
    },
  },
  // ── Relay & Console (unversioned — date-headed) ──────────────────────
  {
    id: 'relay-2026-12-26-ops',
    surface: 'Relay & Console',
    date: '2026-12-26',
    title: 'Redis cache, batch queries & QR provisioning',
    summary: 'Faster list endpoints, an optional Redis cache, and factory-reset QR enrollment beside ADB.',
    sections: {
      Added: [
        'Device Owner QR provisioning (factory-reset Setup Wizard) re-enabled, with a QR generator on the console Enroll page. ADB provisioning remains supported.',
        'Optional Redis cache for hot reads (auth users, latest locations) and rate-limit counters, enabled via PHONELINK_REDIS_URL.',
      ],
      Changed: [
        'Device/deployment/app list endpoints use batch queries — a constant few queries regardless of fleet size.',
      ],
      Fixed: [
        'Orphan-APK sweep could delete a just-uploaded blob before its database row existed (1-hour grace period added).',
        'Password-change token revocation is now exact to the millisecond.',
      ],
    },
  },
  {
    id: 'relay-2026-12-25-postgresql',
    surface: 'Relay & Console',
    date: '2026-12-25',
    title: 'PostgreSQL migration',
    summary: 'Production database moved to PostgreSQL, dual-mode with SQLite for local development.',
    sections: {
      Changed: [
        'Production storage is PostgreSQL via PHONELINK_DATABASE_URL; SQLite remains the default locally and in tests.',
        'Nightly backups use pg_dump when PostgreSQL is configured.',
      ],
    },
  },
  {
    id: 'relay-2026-12-25-app-repository',
    surface: 'Relay & Console',
    date: '2026-12-25',
    title: 'App Repository & deployment engine',
    summary: 'Per-account APK libraries, scheduled deployments with live progress, and Top Admin publish targets.',
    sections: {
      Added: [
        'App Repository: per-account APK libraries with immutable versions and SHA-256 blob storage.',
        'Deployment engine: dispatch with live progress, cancel/retry, scheduling, stale-target recovery, installed-apps view.',
        'Publish targets: Top Admin may publish platform-wide or to selected admins; regular admins publish to their own library only.',
      ],
      Security: [
        'Scoped download tokens bound to device + version.',
        'JWT revocation on password change; dispatch concurrency capped at 5; foreign-key enforcement enabled.',
      ],
    },
  },
  {
    id: 'relay-2026-12-24-developer-platform',
    surface: 'Relay & Console',
    date: '2026-12-24',
    title: 'Developer platform launch',
    summary: 'API keys with scopes, interactive docs, and the /console portal + marketing site.',
    sections: {
      Added: [
        'Developer API keys with read/command scopes and a safe command policy for keys.',
        'Interactive /docs: OpenAPI spec, live request builder, command catalog, CLI reference.',
        'Public marketing site and contact endpoint.',
      ],
      Changed: [
        'Console admin portal moved under /console (the old unprefixed URLs return 404).',
      ],
    },
  },
  {
    id: 'relay-2026-12-22-production-launch',
    surface: 'Relay & Console',
    date: '2026-12-22',
    title: 'Production launch',
    summary: 'Rebuilt console, encrypted mirror relay, and Caddy/PM2 production deployment.',
    sections: {
      Added: [
        'Next.js console with classified routed pages and an E2E mirror page (H.264 in the browser).',
      ],
      Changed: [
        'Screen relay now uses E2E-encrypted binary framing with adaptive quality.',
        'Production deployment standardized on Caddy + PM2 with a documented runbook.',
      ],
    },
  },
];

const TABS: Array<{ id: Surface | 'All'; label: string }> = [
  { id: 'All', label: 'All surfaces' },
  { id: 'Agent', label: 'Agent' },
  { id: 'Admin App', label: 'Admin App' },
  { id: 'CLI', label: 'CLI' },
  { id: 'Relay & Console', label: 'Relay & Console' },
];

function changeCount(release: Release): number {
  return SECTION_ORDER.reduce((sum, type) => sum + (release.sections[type]?.length || 0), 0);
}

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
        All notable changes to the PhoneLink platform will be documented on this page. The format
        is based on{' '}
        <a href="https://keepachangelog.com/en/1.0.0/" target="_blank" rel="noreferrer">
          Keep a Changelog
        </a>
        , and this project adheres to{' '}
        <a href="https://semver.org/spec/v2.0.0.html" target="_blank" rel="noreferrer">
          Semantic Versioning
        </a>
        .
      </p>

      <section className="docs-reference-section changelog-section" id="unreleased">
        <div className="changelog-head changelog-head--static">
          <span className="changelog-head-text">
            <span className="changelog-title-row">
              <span className="changelog-version">Unreleased</span>
              <strong>Coming next</strong>
            </span>
            <span className="changelog-summary">
              Nothing unreleased yet — upcoming changes are collected here and moved into a
              versioned entry at release time.
            </span>
          </span>
        </div>
      </section>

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
              <span className="changelog-count">{changeCount(release)} changes</span>
            </button>
            {open ? (
              <div className="changelog-groups">
                {SECTION_ORDER.filter((type) => release.sections[type]?.length).map((type) => (
                  <div key={type}>
                    <h3 className="changelog-group-title">{type}</h3>
                    <ul className="changelog-list">
                      {release.sections[type]!.map((change) => (
                        <li key={change.slice(0, 48)}>{change}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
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
