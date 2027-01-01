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
    id: 'agent-2.2.9',
    surface: 'Agent',
    kind: 'Improvement',
    version: '2.2.9',
    date: '2026-12-27',
    title: 'Low-latency encoder output',
    summary: 'H.264 frames are delivered the moment the encoder produces them — no polling delay.',
    sections: {
      Changed: [
        'Async MediaCodec callback output replaces the 10 ms dequeue polling loop.',
        'KEY_LATENCY=0 requested for realtime encoding where the codec honours it.',
      ],
    },
  },
  {
    id: 'agent-2.2.8',
    surface: 'Agent',
    kind: 'Improvement',
    version: '2.2.8',
    date: '2026-12-27',
    title: 'OpusHead extraction for Samsung encoders',
    summary: 'Mirror audio works on devices whose Opus encoder returns a composite codec-config blob.',
    sections: {
      Fixed: [
        'Samsung OMX returns csd-0 as an 83-byte multi-section blob; the agent now extracts (or synthesizes) the bare 19-byte OpusHead that WebCodecs and Android decoders require — previously mirror audio was silent with “Unsupported configuration” decoder errors.',
      ],
    },
  },
  {
    id: 'agent-2.2.7',
    surface: 'Agent',
    kind: 'Release',
    version: '2.2.7',
    date: '2026-12-27',
    title: 'Opus mirror audio',
    summary: 'Device audio is encoded as Opus — roughly 10× less bandwidth than raw PCM.',
    sections: {
      Added: [
        'MediaCodec Opus encoding of playback capture (48 kHz stereo, 128 kbps), with the OpusHead carried in the encrypted audio headers.',
      ],
      Changed: [
        'Falls back to raw PCM automatically if the Opus encoder is unavailable or fails mid-stream.',
      ],
    },
  },
  {
    id: 'agent-2.2.6',
    surface: 'Agent',
    kind: 'Improvement',
    version: '2.2.6',
    date: '2026-12-27',
    title: 'Microphone permission prompt',
    summary: 'A missing microphone grant is now prompted in-app instead of silently disabling mirror audio.',
    sections: {
      Added: [
        'Microphone row on the home-screen permission card and the setup checklist, with a one-tap system prompt.',
        'Microphone state exposed in grants and the service-status modal.',
      ],
      Fixed: [
        'Denied RECORD_AUDIO previously left mirror audio silently off with no explanation.',
      ],
    },
  },
  {
    id: 'agent-2.2.5',
    surface: 'Agent',
    kind: 'Improvement',
    version: '2.2.5',
    date: '2026-12-27',
    title: 'PTS timestamps & backlog shedding',
    summary: 'Frames carry encoder presentation timestamps; stale frames are shed under pressure instead of compounding latency.',
    sections: {
      Changed: [
        'Encoder presentationTimeUs is sent as `pts` on H.264 and JPEG packets for receiver-side ordering.',
        'Delta frames are dropped when the socket queue exceeds 512 KB; keyframes always go through.',
      ],
      Fixed: [
        'One failed H.264 configure no longer permanently latches the stream to JPEG.',
        'AVC level is picked by frame size (L5.1 first for >1080p-class frames).',
      ],
    },
  },
  {
    id: 'agent-2.2.4',
    surface: 'Agent',
    kind: 'Improvement',
    version: '2.2.4',
    date: '2026-12-27',
    title: 'Encoder tuning for real-time mirroring',
    summary: 'The H.264 encoder is configured for steady output at the target frame rate.',
    sections: {
      Changed: [
        'Repeat-previous-frame interval now follows the target fps, so 30 fps targets actually emit 30 fps even on static screens.',
        'High profile preferred with Baseline fallback; bitrate cap raised to 8 Mbps.',
        'Runtime parameter changes are limited to adaptive-tier changes instead of per-frame reconfigures.',
      ],
    },
  },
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
    id: 'admin-2.2.4',
    surface: 'Admin App',
    kind: 'Improvement',
    version: '2.2.4',
    date: '2026-12-27',
    title: 'Audio/video thread isolation',
    summary: 'Audio playback can no longer stall mirror video frames.',
    sections: {
      Changed: [
        'Audio decrypt, decode, and playback run on a dedicated thread; blocking AudioTrack writes never delay video packet handling.',
      ],
    },
  },
  {
    id: 'admin-2.2.3',
    surface: 'Admin App',
    kind: 'Release',
    version: '2.2.3',
    date: '2026-12-27',
    title: 'Native mirror audio (Opus)',
    summary: 'Hear device audio in the admin app during mirroring, decoded natively.',
    sections: {
      Added: [
        'MediaCodec Opus decoding into an AudioTrack for kind-2 audio packets, with PCM fallback for older agents.',
        'Audio decoder/track state resets on each new E2E handshake and on stop.',
      ],
    },
  },
  {
    id: 'admin-2.2.2',
    surface: 'Admin App',
    kind: 'Improvement',
    version: '2.2.2',
    date: '2026-12-27',
    title: 'Fast touch gestures',
    summary: 'Mirror taps and swipes go straight to the phone — no HTTP round trip, no command log.',
    sections: {
      Changed: [
        'Touch gestures use the fire-and-forget control channel over the admin WebSocket.',
      ],
    },
  },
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
    id: 'cli-2.8.0',
    surface: 'CLI',
    kind: 'Release',
    version: '2.8.0',
    date: '2027-01-01',
    title: 'Binary-streamed downloads, accessibility actions & faster mirror defaults',
    summary: 'Downloads stream as binary frames instead of base64 JSON, accessibility actions now mean what they say, and screen sharing defaults to 30 fps. Works with any v2 relay; binary downloads, accessibility on/off and screen keyframe need the first agent build after 2.2.9 (older agents use automatic fallbacks).',
    sections: {
      Added: [
        '`download` and `play` stream files via the binary fs_chunk_bin protocol (64 KiB raw frames), falling back to legacy chunked base64 on older agents.',
        '`accessibility on|off|block|allow` (and `policy accessibility …`): on/off force-toggle the service, block/allow changes only the Device Owner lock. `lock`/`unlock`/`enable`/`disable` remain as aliases.',
        '`screen keyframe` forces an immediate IDR + SPS/PPS resync on the phone.',
        '`policy status` also prints accessibility active/locked state.',
      ],
      Changed: [
        '`screen start` defaults to 720/30/70 (was 720/8/70) for near-real-time mirroring.',
        '`accessibility on/off` no longer toggle the permitted-services lock — use block/allow for that.',
      ],
      Deprecated: [
        'Pre-2.8.0 `accessibility on|off` permit semantics (on = lock, off = clear lock) — use block/allow for the lock.',
        'Alias words `lock`/`unlock`/`enable`/`disable`/`clear` for accessibility actions (still accepted).',
        'Legacy base64 `fs_chunk` download path (automatic fallback for older agents only).',
      ],
    },
  },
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
    id: 'relay-2026-12-27-latency',
    surface: 'Relay & Console',
    kind: 'Improvement',
    date: '2026-12-27',
    title: 'Mirroring latency & A/V sync',
    summary: 'Less image delay and audio locked to the picture during mirroring.',
    sections: {
      Changed: [
        'Relay sheds stale delta frames (and stale audio past 1 MB buffered) when a viewer socket is backed up, instead of queueing seconds of media; keyframes always pass.',
        'Web mirror sheds delta frames based on decoder queue depth and flushes the decoder when a keyframe arrives behind a deep queue.',
        'Audio is scheduled on the video PTS timeline via device capture timestamps, bounded to 300 ms ahead; jitter prime reduced from 120 ms to 80 ms.',
      ],
    },
  },
  {
    id: 'relay-2026-12-27-fast-control',
    surface: 'Relay & Console',
    kind: 'Improvement',
    date: '2026-12-27',
    title: 'Fast control channel for mirror gestures',
    summary: 'Taps, swipes, scrolls, and keys reach the phone without the HTTP command path.',
    sections: {
      Added: [
        'Admin-WebSocket control messages relayed straight to the device socket with reserved negative fire-and-forget ids (results dropped at the relay).',
      ],
      Security: [
        'Tenant access is checked per message, with a 120/s per-socket rate bucket.',
      ],
      Changed: [
        'Fast-path gestures write no command log; discrete commands still use the logged HTTP path.',
      ],
    },
  },
  {
    id: 'relay-2026-12-27-mirror-audio',
    surface: 'Relay & Console',
    kind: 'Release',
    date: '2026-12-27',
    title: 'Mirror audio playback & Opus decoding',
    summary: 'The web console now plays device audio during mirroring, including Opus streams.',
    sections: {
      Added: [
        'WebAudio playback of E2E-encrypted device audio with a jitter buffer, created in the Start Mirror gesture.',
        'WebCodecs Opus decoding (with raw-PCM fallback for older agents) and OpusHead sanitization for composite encoder headers.',
        'Audio decrypts on its own queue, never blocked behind video decrypts.',
      ],
      Changed: [
        'The audio on/off preference is persisted across sessions, with a warning when starting a mirror with audio off.',
      ],
    },
  },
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
  return `${MONTH_SHORT[Number(m[2]) - 1]}. ${Number(m[3])}`;
}

function fullDate(date: string): string {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return date;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

export default function Changelog() {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const months = useMemo(() => {
    const groups = new Map<string, Release[]>();
    for (const entry of ENTRIES) {
      const key = monthKeyOf(entry.date);
      const list = groups.get(key) || [];
      list.push(entry);
      groups.set(key, list);
    }
    return [...groups.entries()];
  }, []);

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
                  <span className="gh-dateline">
                    <span className="gh-date">{dateChip(release.date)}</span>
                    <span className="gh-type">{release.kind}</span>
                  </span>
                  <span className="gh-title">
                    <strong>{heading}</strong>
                    <span className="gh-meta">
                      {release.surface} · {fullDate(release.date)}
                    </span>
                  </span>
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
    </section>
  );
}
