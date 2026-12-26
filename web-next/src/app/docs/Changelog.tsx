'use client';

import React, { useMemo, useState } from 'react';
import PortalIcon from '@/components/PortalIcon';

// Platform changelog in the GitHub-blog style: entries grouped by month
// as clean one-line rows (date · type · title · surface label). Clicking
// a row expands it downward to reveal the summary and the categorized
// changes (Keep a Changelog groups: Added / Changed / Deprecated /
// Removed / Fixed / Security). Newest first.
//
// Maintenance: collect upcoming work in UNRELEASED first; at release time
// move it into a new entry at the top of ENTRIES (newest first overall).
// Relay & Console is unversioned, so its entries are date-headed.

type Surface = 'Agent' | 'Admin App' | 'CLI' | 'Relay & Console';
type ChangeType = 'Added' | 'Changed' | 'Deprecated' | 'Removed' | 'Fixed' | 'Security';
type Kind = 'Release' | 'Improvement' | 'Security';

interface Release {
  id: string;
  surface: Surface;
  kind: Kind;
  version?: string;
  date: string; // ISO 8601 (YYYY-MM-DD), or a range for grouped early patches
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
    kind: 'Release',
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
    kind: 'Improvement',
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
    kind: 'Release',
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
    kind: 'Release',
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
    kind: 'Release',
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
    kind: 'Improvement',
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
    kind: 'Release',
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
    kind: 'Release',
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
    kind: 'Release',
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
    kind: 'Release',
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
    kind: 'Release',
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
    kind: 'Improvement',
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
    kind: 'Release',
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
    kind: 'Improvement',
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
    kind: 'Release',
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
    kind: 'Release',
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
    kind: 'Release',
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

const FILTERS: Array<{ id: Kind | 'All'; label: string }> = [
  { id: 'All', label: 'All' },
  { id: 'Release', label: 'New releases' },
  { id: 'Improvement', label: 'Improvements' },
  { id: 'Security', label: 'Security' },
];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function monthKeyOf(date: string): string {
  return date.slice(0, 7); // YYYY-MM (works for ranges too)
}

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[(m || 1) - 1]} ${y}`;
}

function dateChip(date: string): string {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${MONTH_SHORT[Number(m[2]) - 1]} ${Number(m[3])}`;
}

function matchesFilter(release: Release, filter: Kind | 'All'): boolean {
  if (filter === 'All') return true;
  if (filter === 'Security') return Boolean(release.sections.Security?.length);
  return release.kind === filter;
}

export default function Changelog() {
  const [filter, setFilter] = useState<Kind | 'All'>('All');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const visible = useMemo(
    () => ENTRIES.filter((r) => matchesFilter(r, filter)),
    [filter],
  );

  const months = useMemo(() => {
    const groups = new Map<string, Release[]>();
    for (const entry of visible) {
      const key = monthKeyOf(entry.date);
      const list = groups.get(key) || [];
      list.push(entry);
      groups.set(key, list);
    }
    return [...groups.entries()];
  }, [visible]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderBody = (release: Release) => (
    <div className="gh-body">
      <p className="gh-body-summary">{release.summary}</p>
      {SECTION_ORDER.filter((type) => release.sections[type]?.length).map((type) => (
        <div key={type}>
          <h4 className="changelog-group-title">{type}</h4>
          <ul className="changelog-list">
            {release.sections[type]!.map((change) => (
              <li key={change.slice(0, 48)}>{change}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );

  return (
    <section className="docs-static-page">
      <h1>Changelog</h1>
      <p className="docs-description">
        All notable changes to the PhoneLink platform, newest first. The format is based on{' '}
        <a href="https://keepachangelog.com/en/1.0.0/" target="_blank" rel="noreferrer">
          Keep a Changelog
        </a>
        , and this project adheres to{' '}
        <a href="https://semver.org/spec/v2.0.0.html" target="_blank" rel="noreferrer">
          Semantic Versioning
        </a>
        . Click an entry to expand it.
      </p>

      <div className="cli-toc" role="tablist" aria-label="Filter changelog by type">
        {FILTERS.map((f) => (
          <a
            key={f.id}
            href="#unreleased"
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

      <section id="unreleased" className="gh-entry">
        <button
          type="button"
          className="gh-row"
          aria-expanded={expanded.has('unreleased')}
          onClick={() => toggle('unreleased')}
        >
          <span className="gh-date">Next</span>
          <span className="gh-kind gh-kind--unreleased">Unreleased</span>
          <span className="gh-title">
            <strong>Coming next</strong>
          </span>
          <span className="gh-label">All surfaces</span>
          <span className={`gh-chevron${expanded.has('unreleased') ? ' is-open' : ''}`}>
            <PortalIcon name="chevron" />
          </span>
        </button>
        {expanded.has('unreleased') ? (
          <p className="gh-body-summary gh-body-pad">
            Nothing unreleased yet — upcoming changes are collected here and moved into a
            versioned entry at release time.
          </p>
        ) : null}
      </section>

      {months.map(([monthKey, entries]) => (
        <div key={monthKey}>
          <h2 className="gh-month">{monthLabel(monthKey)}</h2>
          {entries.map((release) => {
            const open = expanded.has(release.id);
            const heading = release.version
              ? `${release.surface} ${release.version}: ${release.title}`
              : release.title;
            return (
              <section key={release.id} id={release.id} className="gh-entry">
                <button
                  type="button"
                  className="gh-row"
                  aria-expanded={open}
                  onClick={() => toggle(release.id)}
                >
                  <span className="gh-date">{dateChip(release.date)}</span>
                  <span className={`gh-kind gh-kind--${release.kind.toLowerCase()}`}>
                    {release.kind}
                  </span>
                  <span className="gh-title">
                    <strong>{heading}</strong>
                    {!open ? <span className="gh-teaser">{release.summary}</span> : null}
                  </span>
                  <span className="gh-label">{release.surface}</span>
                  <span className={`gh-chevron${open ? ' is-open' : ''}`}>
                    <PortalIcon name="chevron" />
                  </span>
                </button>
                {open ? renderBody(release) : null}
              </section>
            );
          })}
        </div>
      ))}

      {visible.length === 0 ? (
        <p className="docs-description">No entries of this type yet.</p>
      ) : null}
    </section>
  );
}
