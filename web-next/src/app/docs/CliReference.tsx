'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import CodeExample from '@/components/marketing/CodeExample';

const TOC = [
  { id: 'cli-install', label: 'Install & sign in' },
  { id: 'cli-devices', label: 'Devices' },
  { id: 'cli-status', label: 'Status & info' },
  { id: 'cli-location', label: 'Location' },
  { id: 'cli-lock', label: 'Lock & factory reset' },
  { id: 'cli-policies', label: 'Device Owner policies' },
  { id: 'cli-interaction', label: 'Interaction & media' },
  { id: 'cli-touch', label: 'Touch & typing' },
  { id: 'cli-screen', label: 'Screen sharing' },
  { id: 'cli-files', label: 'Files' },
  { id: 'cli-push', label: 'Publish apps' },
  { id: 'cli-flags', label: 'Flags' },
  { id: 'cli-sessions', label: 'Sessions' },
  { id: 'cli-troubleshooting', label: 'Troubleshooting' },
];

const FLAGS: Array<[string, string]> = [
  ['--host <host>', 'Relay host (or --host=<host>); overrides env/session. A pasted http://host:port URL is normalized.'],
  ['--port <port> / -p', 'Relay port (default 443 for the production host, 7842 for a custom --host).'],
  ['--tls', 'Use HTTPS/WSS (saved with the login session; env PHONELINK_TLS=1).'],
  ['--token <jwt>', 'Auth token (overrides the saved session).'],
  ['--email <e> / --password <p>', 'Login credentials.'],
  ['--device <id> / -d', 'Active device id for one-shot commands.'],
  ['--timeout <ms> / -t', 'Command timeout in milliseconds (default 30000).'],
  ['--json', 'Machine-readable output.'],
  ['--help / -h', 'Show help.'],
];

const STATUS_COMMANDS: Array<[string, string]> = [
  ['ping', 'Round-trip check to the device.'],
  ['status', 'Selected device, connection state, battery, cwd.'],
  ['info', 'System + network summary with Device Owner/admin flags.'],
  ['battery', 'Level, charging state, temperature, voltage, health.'],
  ['power', 'Screen state, saver mode, plugged source.'],
  ['uptime', 'Device uptime in ms.'],
  ['storage', 'Internal storage totals.'],
  ['memory', 'RAM totals and low-memory flag.'],
  ['display', 'Resolution, density, refresh rate.'],
  ['network', 'Interfaces and IP addresses.'],
  ['system', 'Full system snapshot (battery + network included).'],
  ['grants', 'Device Admin / Device Owner / permission grants.'],
];

export default function CliReference() {
  const [activeSection, setActiveSection] = useState(TOC[0].id);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveSection(entry.target.id);
        }
      },
      { rootMargin: '-30% 0px -60% 0px', threshold: 0 },
    );
    for (const item of TOC) {
      const el = document.getElementById(item.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  return (
    <section className="docs-static-page">
      <h1>PhoneLink CLI</h1>
      <p className="docs-description">
        Command your managed Android devices from the terminal — sign in, inspect, control,
        publish apps, and (when you mean it) factory reset. Every example is copy-ready;
        swap in your email, password, and device IDs.
      </p>

      <nav className="cli-toc" aria-label="CLI documentation sections">
        {TOC.map((item) => (
          <a
            key={item.id}
            href={`#${item.id}`}
            className={activeSection === item.id ? 'active' : undefined}
            aria-current={activeSection === item.id ? 'true' : undefined}
          >
            {item.label}
          </a>
        ))}
      </nav>

      <section className="docs-reference-section" id="cli-install">
        <h2>Install &amp; sign in</h2>
        <div className="docs-callout">
          <strong>Requirements.</strong>
          <p>
            Node.js with npm for the CLI itself. Device commands need a paired PhoneLink agent;
            app commands (<code>app_inventory</code>, <code>app_install</code>, <code>open_app</code>)
            {' '}and <code>push</code> installations need agent <strong>2.2.1+</strong> on the target
            device. Signing in uses an account session (JWT) — API keys cannot publish apps.
          </p>
        </div>
        <p>Install the CLI globally, then sign in. Your session (token + server) is saved to <code>~/.phonelink/session.json</code> (mode <code>0600</code>) and reused by every later command.</p>
        <CodeExample title="Quick start" code={`npm i -g phonelink-cli            # install the CLI (once)
phonelink login client@example.com <your-password>   # sign in — session saved for later commands
phonelink devices                 # list your managed phones
phonelink use <device-id>         # select the active device
phonelink ping                    # check the device responds`} />
        <CodeExample title="Output" variant="output" code={`logged in as client@example.com (admin)`} />
        <p>Target a non-production relay with global flags (they can go before or after the command):</p>
        <CodeExample code={`phonelink --host 192.168.1.10 --port 7842 login client@example.com <your-password>   # LAN/local relay
phonelink --host phonelink.fikashop.app --tls login client@example.com <your-password>       # production over HTTPS`} />
        <CodeExample code={`phonelink logout   # clear the saved session`} />
      </section>

      <section className="docs-reference-section" id="cli-compatibility">
        <h2>Compatibility &amp; deprecations</h2>
        <p>CLI <strong>2.8.0</strong> works against any v2 relay — no server upgrade required. Feature support depends on the agent build on the target phone:</p>
        <ul className="docs-bullet-list">
          <li><strong>Binary-streamed <code>download</code>/<code>play</code>, <code>accessibility on|off</code>, <code>screen keyframe</code></strong> — need the first agent build after 2.2.9. On older agents the CLI falls back automatically: downloads use the legacy chunked path, <code>accessibility on</code> locks the policy, and <code>accessibility off</code> reports that an updated agent is required.</li>
          <li><strong><code>block</code>/<code>allow</code>, 30 fps screen start, <code>policy status</code> active/locked lines</strong> — work on older agents too (via the legacy permit flag / existing status commands).</li>
        </ul>
        <p><strong>Deprecated in 2.8.0</strong> (still accepted, may be removed in a future major):</p>
        <ul className="docs-bullet-list">
          <li>Pre-2.8.0 <code>accessibility on|off</code> semantics (on = lock permitted services, off = clear lock). Use <code>block</code>/<code>allow</code> for the lock and <code>on</code>/<code>off</code> for the service itself.</li>
          <li>Alias words <code>lock</code>/<code>unlock</code>/<code>enable</code>/<code>disable</code>/<code>clear</code> for accessibility actions.</li>
          <li>The legacy base64 <code>fs_chunk</code> download path — kept only as an automatic fallback for older agents.</li>
        </ul>
      </section>

      <section className="docs-reference-section" id="cli-devices">
        <h2>Link &amp; select devices</h2>
        <p>Link a phone with the pairing token shown on its screen, then pick the active device:</p>
        <CodeExample code={`phonelink claim <pairing-token-from-phone> [optional-alias]   # link a phone with the token shown on its screen
phonelink devices                               # list managed phones (* = active device)
phonelink use <device-id>                       # select the active device saved in your session`} />
        <CodeExample title="Output" variant="output" code={`MANAGED DEVICES (1)

ID                                    MODEL            ADMIN                  STATUS
* 11111111-1111-4111-8111-111111111111  Pixel 8          client@example.com   ONLINE`} />
        <p>Or skip selection with the one-shot <code>--device</code> flag:</p>
        <CodeExample code={`phonelink --device <device-id> ping   # one-shot against a specific device, no session selection needed`} />
      </section>

      <section className="docs-reference-section" id="cli-status">
        <h2>Status &amp; device info</h2>
        <p>Read-only snapshots of the selected device. Copy them all, or pick the rows you need:</p>
        <table className="mkt-flags-table">
          <thead>
            <tr><th>Command</th><th>What it returns</th></tr>
          </thead>
          <tbody>
            {STATUS_COMMANDS.map(([name, desc]) => (
              <tr key={name}>
                <td><code>{name}</code></td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <CodeExample code={`# read-only snapshots — safe to run anytime
phonelink ping      # is the device answering? (round-trip ms)
phonelink status    # selected device + connection state
phonelink info      # system summary incl. Device Owner/admin flags
phonelink battery   # level, charging, temperature, health
phonelink power     # screen on/off, power saver, plugged source
phonelink uptime    # how long the device has been up
phonelink storage   # internal storage totals
phonelink memory    # RAM totals
phonelink display   # resolution, density, refresh rate
phonelink network   # interfaces and IP addresses
phonelink system    # full snapshot (battery + network included)
phonelink grants    # Device Admin / Device Owner / permission grants`} />
      </section>

      <section className="docs-reference-section" id="cli-location">
        <h2>Location</h2>
        <CodeExample code={`phonelink locate            # current fix
phonelink locate last     # last known fix
phonelink locate live     # wait for a fresh fix
phonelink locate history  # saved locations
phonelink locate status   # is location reporting on?
phonelink locate on       # enable (locks the setting on Device Owner devices)
phonelink locate off      # disable`} />
      </section>

      <section className="docs-reference-section" id="cli-lock">
        <h2>Lock, PIN &amp; factory reset</h2>
        <CodeExample code={`phonelink lock                      # lock the screen now
phonelink unlock <pin>              # unlock by entering the PIN for the user
phonelink set-pin <new-pin-or-password>   # change the device PIN/password remotely
phonelink lock-password             # DISABLE password changes (freeze the current password)
phonelink unlock-password           # re-allow password changes
phonelink password-rules 8 numeric  # require min length 8, numeric only`} />
        <p>
          On Device Owner devices, <code>set-pin</code> uses Android’s secure passcode reset, so after a
          one-time on-device confirmation, remote PIN changes need no prompts. If the device reports
          <code> still frozen</code> for password-policy commands, the managed lock could not be cleared.
        </p>
        <p className="docs-policy-warning">
          <strong>Factory reset:</strong> <code>wipe</code> erases the device (Device Owner wipe).
          It requires your administrator password as confirmation and cannot be undone.
        </p>
        <CodeExample code={`phonelink wipe <your-admin-password>`} />
      </section>

      <section className="docs-reference-section" id="cli-policies">
        <h2>Device Owner policies</h2>
        <p>
          These mutate the phone’s managed-device posture. Restrictions and unenroll take effect
          immediately — double-check the target device before running them.
        </p>
        <CodeExample code={`phonelink policy status             # Device Owner/admin state on this phone
phonelink policy accessibility on   # force-enable the PhoneLink accessibility service (verified active)
phonelink policy accessibility off  # disable the PhoneLink accessibility service
phonelink policy accessibility block   # lock permitted services to PhoneLink only (on/off unchanged)
phonelink policy accessibility allow   # clear that lock (on/off unchanged)
phonelink policy restrictions on    # apply lockdown (block installs etc.)
phonelink policy restrictions off   # clear restrictions
phonelink policy provision          # print the ADB command to provision Device Owner
phonelink policy audit              # recent on-device policy audit events
phonelink policy complexity high    # require a stronger password (none|low|medium|high)
phonelink policy min-length 8       # enforce a minimum password length (1-16)
phonelink policy unenroll <recovery-token>   # remove Device Owner enrollment
phonelink accessibility status      # active? enabled in Settings? locked to PhoneLink?`} />
      </section>

      <section className="docs-reference-section" id="cli-interaction">
        <h2>Interaction &amp; media</h2>
        <p><strong>Sound &amp; attention:</strong></p>
        <CodeExample code={`phonelink wake                      # turn the screen on
phonelink ring                      # vibrate continuously (find-my-phone)
phonelink vibrate                   # same as ring
phonelink vibrate-stop              # stop the vibration
phonelink stop                      # stop ringing/vibration (alias: find-phone)
phonelink mute                      # mute media volume
phonelink unmute                    # restore media volume
phonelink volume 60                 # set media volume (0-100)
phonelink vol+ 2                    # step volume up
phonelink vol- 1                    # step volume down`} />
        <p><strong>Clipboard &amp; opening things:</strong></p>
        <CodeExample code={`phonelink clip "Meeting moved to 3pm"   # put text on the device clipboard
phonelink clip                      # read the device clipboard
phonelink toast "Hello from the terminal"   # show a message popup on the phone
phonelink open https://example.com  # open a link on the device
phonelink open-app com.whatsapp     # open an installed app directly, no chooser (agent 2.2.1+)`} />
        <CodeExample title="Output" variant="output" code={`opened com.whatsapp (com.whatsapp.Main)`} />
      </section>

      <section className="docs-reference-section" id="cli-touch">
        <h2>Touch &amp; typing</h2>
        <p>Coordinates are device pixels unless noted. Touch commands need the accessibility service enabled on the phone.</p>
        <CodeExample code={`phonelink tap 540 1200              # tap at x, y (device pixels)
phonelink swipe 540 1800 540 900 300   # drag from (x1,y1) to (x2,y2) over duration ms
phonelink scroll 540 1200 up        # scroll at x, y (up|down|left|right)
phonelink type "hello from the CLI" # type into the focused field
phonelink search "weather"          # type into the focused search field
phonelink key home                  # system Home key
phonelink key back                  # system Back key`} />
      </section>

      <section className="docs-reference-section" id="cli-screen">
        <h2>Screen sharing</h2>
        <p>
          Screenshots and streams can contain sensitive on-screen data — treat saved shots
          like device exports and store them accordingly.
        </p>
        <CodeExample code={`phonelink screen open               # open the mirror page for the selected device in your browser
phonelink screen start              # start sharing the device screen
phonelink screen status             # is sharing running? stream stats
phonelink screen screenshot ./shot.jpg   # save the latest frame to a local file
phonelink screen resolution 1080    # set capture width in px
phonelink screen fps 12             # set frames per second
phonelink screen quality high       # low | medium | high (or 20-95)
phonelink screen stop               # stop sharing`} />
      </section>

      <section className="docs-reference-section" id="cli-files">
        <h2>Files on the device</h2>
        <p>Paths are absolute device paths, or relative to the CLI’s current directory on the phone (start: <code>/storage/emulated/0</code>).</p>
        <CodeExample code={`phonelink ls                        # list the device's current directory
phonelink ls /storage/emulated/0/DCIM   # list a specific directory
phonelink cd DCIM                   # change directory on the device (session only)
phonelink pwd                       # print the device working directory
phonelink cat /storage/emulated/0/notes.txt   # print a text file from the device
phonelink download /storage/emulated/0/DCIM/photo.jpg ./photo.jpg   # copy a device file to this machine
phonelink upload ./notes.txt notes.txt   # send a local file to the device
phonelink mkdir /storage/emulated/0/reports   # create a directory on the device
phonelink rm /storage/emulated/0/reports/old.txt   # delete a path on the device
phonelink mv /storage/emulated/0/old.txt new-name.txt   # rename/move on the device
phonelink play /storage/emulated/0/ringtones/alarm.ogg   # play a media file on the device
phonelink storage-grant             # grant PhoneLink storage permissions (Device Owner)`} />
      </section>

      <section className="docs-reference-section" id="cli-push">
        <h2>Publish an app (push)</h2>
        <p>
          Point <code>push</code> at a local APK and it uploads to your App Library — package,
          version, and minimum SDK are read from the file when the server has SDK tools.
          Default target is your own account only.
        </p>
        <CodeExample code={`phonelink push ./app-release.apk        # upload APK to your library (metadata auto-read)
phonelink push ~/Downloads/checkers.apk --notes "Friday build"   # with release notes
phonelink push ./app.apk --name "My App" --version-code 42   # override display name / version code`} />
        <p>Top Admins can widen the audience — regular admins always publish to their own library only:</p>
        <CodeExample code={`phonelink push ./app.apk --target platform   # every administrator can see + deploy it
phonelink push ./app.apk --target shared --share-with teammate@example.com,other@example.com   # only the listed accounts`} />
        <CodeExample title="Output" variant="output" code={`pushed My App (com.example.app) 1.2.0 (42) — sha256 9f2c… , target: owner`} />
        <p>
          Re-pushing an existing versionCode fails (versions are immutable) — bump the version
          code and retry. Devices need agent 2.2.1+ to receive installations. Manage published
          apps in the console under <Link href="/console/apps">Apps</Link> and{' '}
          <Link href="/console/apk-hangar">APK Hangar</Link>.
        </p>
      </section>

      <section className="docs-reference-section" id="cli-flags">
        <h2>Global flags</h2>
        <table className="mkt-flags-table">
          <thead>
            <tr><th>Flag</th><th>Description</th></tr>
          </thead>
          <tbody>
            {FLAGS.map(([flag, desc]) => (
              <tr key={flag}>
                <td><code>{flag}</code></td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Credentials and relay address can also come from environment variables:
          {' '}<code>PHONELINK_TOKEN</code>, <code>PHONELINK_EMAIL</code>, <code>PHONELINK_PASSWORD</code>,
          {' '}<code>PHONELINK_DEVICE_ID</code>, <code>PHONELINK_HOST</code>, <code>PHONELINK_PORT</code>,
          {' '}<code>PHONELINK_TLS</code>, <code>PHONELINK_SESSION_FILE</code>.
        </p>
      </section>

      <section className="docs-reference-section" id="cli-sessions">
        <h2>One-shot or interactive</h2>
        <p>
          With a command argument (<code>phonelink ring</code>) the CLI runs once and exits — perfect for
          scripts. Without arguments it opens an interactive session where commands run against
          the selected device until you type <code>exit</code> (alias <code>quit</code>).
        </p>
        <CodeExample code={`phonelink
phonelink> devices
phonelink> use <device-id>
phonelink> locate live
phonelink> exit`} />
        <p>
          Prefer endpoints over terminals? Open{' '}
          <Link href="/docs?operation=sendDeviceCommand" className="docs-text-link">
            the command endpoint <PortalIcon name="arrow-right" />
          </Link>.
        </p>
      </section>

      <section className="docs-reference-section" id="cli-troubleshooting">
        <h2>Troubleshooting</h2>
        <table className="mkt-flags-table">
          <thead>
            <tr><th>Symptom</th><th>Fix</th></tr>
          </thead>
          <tbody>
            <tr>
              <td><code>not logged in</code> / session expired</td>
              <td>Run <code>phonelink login &lt;email&gt; &lt;password&gt;</code> again. Sessions live in <code>~/.phonelink/session.json</code> (override with <code>PHONELINK_SESSION_FILE</code>).</td>
            </tr>
            <tr>
              <td><code>no target device selected</code></td>
              <td>Run <code>phonelink use &lt;device-id&gt;</code> in the session, or pass <code>--device &lt;id&gt;</code> per command.</td>
            </tr>
            <tr>
              <td><code>device is offline</code> / timeouts</td>
              <td>Wake the phone and check its Wi-Fi. Commands need a live device socket; <code>--timeout &lt;ms&gt;</code> raises the wait for slow networks.</td>
            </tr>
            <tr>
              <td><code>unknown command: open_app</code> (or <code>app_*</code>)</td>
              <td>The agent is older than 2.2.1 (app commands) — update it first via <Link href="/console/deployments">Deployments</Link> or USB install.</td>
            </tr>
            <tr>
              <td><code>Unsupported URL scheme</code> from <code>open</code></td>
              <td><code>open</code> only accepts http/https/mailto/geo/tel links. To launch an installed app, use <code>open-app &lt;packageName&gt;</code> instead.</td>
            </tr>
            <tr>
              <td>Connection refused / wrong port</td>
              <td>Production is <code>https://phonelink.fikashop.app</code> (TLS on, port 443). Custom hosts default to plain HTTP on 7842 — add <code>--tls</code> or set <code>PHONELINK_TLS=1</code> for HTTPS relays.</td>
            </tr>
            <tr>
              <td><code>push</code> says version already exists</td>
              <td>Versions are immutable. Bump <code>--version-code</code> (or the APK’s own version code) and push again.</td>
            </tr>
            <tr>
              <td><code>push</code> cannot read package/version</td>
              <td>The server has no Android SDK tools on PATH. Pass <code>--package</code> and <code>--version-code</code> explicitly (see Publish above).</td>
            </tr>
          </tbody>
        </table>
      </section>
    </section>
  );
}
