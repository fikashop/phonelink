// Marketing content model for the public site (src/app/(marketing)/).
// Every capability claim here is traced to an implemented console page or
// backend route (see web-next/public/openapi.json and PRODUCT.md). No
// pricing, certifications, testimonials, or roadmap features are described
// as available.

export type MockVariant =
  | 'devices'
  | 'enrollment'
  | 'command'
  | 'screen'
  | 'policies'
  | 'apps'
  | 'monitoring'
  | 'location'
  | 'audit';

export interface Capability {
  title: string;
  text: string;
}

export interface RelatedLink {
  href: string;
  label: string;
}

export interface FeaturePageData {
  path: string;
  navLabel: string;
  metaTitle: string;
  metaDescription: string;
  eyebrow: string;
  headline: string;
  lede: string;
  intro: string[];
  capabilities: Capability[];
  mock: MockVariant;
  useCaseTitle: string;
  useCase: string;
  related: RelatedLink[];
}

export const PLATFORM_PAGES: FeaturePageData[] = [
  {
    path: '/platform/device-management',
    navLabel: 'Device Management',
    metaTitle: 'Device Management',
    metaDescription:
      'Manage your enrolled Android fleet from one console: live status, device detail, search, and account-scoped device lists.',
    eyebrow: 'Platform · Device Management',
    headline: 'Every managed device, in one list.',
    lede: 'The PhoneLink console brings your enrolled Android devices into a single operational view covering status, identity, and detail, without chasing individual phones.',
    intro: [
      'Administrators sign in to the web console and see the devices paired to their account. Each device opens into a single detail view with Overview, Security & Policies, Files, Location, Screen Mirror, and Activity tabs, so status checks and follow-up actions happen in one place.',
      'Device information comes from the device itself as it checks in with the relay: model, connection state, battery, network, and last-seen time. Nothing on this page depends on a separate monitoring service.',
    ],
    capabilities: [
      {
        title: 'Fleet at a glance',
        text: 'Online or offline, model, battery, network, and last-seen time for every device paired to your account.',
      },
      {
        title: 'One detail view per device',
        text: 'Overview, security, files, location, screen mirror, and activity tabs for the device you are working on.',
      },
      {
        title: 'Find a device quickly',
        text: 'Search the fleet by device alias, model, or ID from the console top bar.',
      },
      {
        title: 'Account-scoped fleets',
        text: 'Devices belong to the administrator account that claimed them, keeping separate teams’ fleets separate.',
      },
    ],
    mock: 'devices',
    useCaseTitle: 'Start-of-day fleet check',
    useCase:
      'Open the console, scan which phones are online and charging, then open a single device to review its recent activity before the working day begins.',
    related: [
      { href: '/platform/device-enrollment', label: 'Device Enrollment' },
      { href: '/platform/device-monitoring', label: 'Device Monitoring' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/platform/device-enrollment',
    navLabel: 'Device Enrollment',
    metaTitle: 'Device Enrollment',
    metaDescription:
      'Enroll Android phones with a QR scan. No IT team is needed. New or factory-reset phones can enroll as Device Owner over QR; phones with data can join over USB/ADB without losing anything.',
    eyebrow: 'Platform · Device Enrollment',
    headline: 'Enroll a phone by scanning one QR code. No IT team required.',
    lede: 'Your team operates the PhoneLink relay once; after that, enrollment needs no specialist. Create a QR code in the console, scan it with the phone, and it links to your account. Factory-reset phones even enroll themselves as Device Owner in the Setup Wizard.',
    intro: [
      'Getting started takes three steps: pick how to link, scan or enter the code, and the phone appears in your console. If you can scan a QR code, you can enroll a phone without technical training. Once claimed, the device reports its model, battery, network, and granted capabilities to the relay and shows up in the fleet list.',
      'Have important data on the phone you can’t lose? Don’t factory-reset it. Use the USB option instead: link the already-set-up phone by QR or token, or provision it over USB/ADB, and everything stays intact. The factory-reset QR is only for new or empty phones.',
      'Because enrollment is tied to an administrator account, devices handed between staff can stay enrolled to the same organisational account instead of being re-registered person by person.',
    ],
    capabilities: [
      {
        title: 'Console-generated invites',
        text: 'Create an admin invite from the Enrollment page and hand it to the person holding the device.',
      },
      {
        title: 'Pairing by claim token',
        text: 'Devices that start pairing present a claim the administrator accepts from the console.',
      },
      {
        title: 'Fleet visibility after check-in',
        text: 'After pairing, the device checks in with its model, battery, network, and reported grants, and shows up in the device list.',
      },
      {
        title: 'Clean removal',
        text: 'Devices you no longer manage can be removed from their device page.',
      },
      {
        title: 'QR provisioning for factory-reset phones',
        text: 'We offer QR provisioning: on a new or factory-reset phone, scan from the Android Setup Wizard and the phone enrolls as Device Owner with no USB or ADB. The phone then links to your account automatically.',
      },
      {
        title: 'USB option: your data stays',
        text: 'Phones with important data never need a reset: link them as-is by QR or token, or provision over USB/ADB. Photos, apps, and accounts stay put.',
      },
    ],
    mock: 'enrollment',
    useCaseTitle: 'Rolling out phones to a team',
    useCase:
      'A team lead with no IT background creates QR codes in the console, hands each phone to its user to scan, and watches the fleet list fill up, with no cables, configuration, or specialist needed. Phones already in use join over USB instead, with their data untouched.',
    related: [
      { href: '/platform/device-management', label: 'Device Management' },
      { href: '/platform/remote-management', label: 'Remote Management' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/platform/remote-management',
    navLabel: 'Remote Management',
    metaTitle: 'Remote Management',
    metaDescription:
      'Send supported commands to managed Android devices from the console, mobile admin, CLI, or scoped API keys, with results and logs.',
    eyebrow: 'Platform · Remote Management',
    headline: 'Send a command. See the result.',
    lede: 'Administrators can run supported commands on managed phones from the browser console or mobile admin app, and integrations can do the same through the API.',
    intro: [
      'Commands are dispatched from the console over the administrator connection to the paired device, and the device’s result is returned to the console. Each command is tracked and recorded in the device’s activity, so there is a per-device history of what was asked and what came back.',
      'The same command endpoint is available to integrations holding a `devices:command` API key created by an administrator in Settings. Which commands a phone supports is defined by the PhoneLink Android client and documented in the API reference.',
    ],
    capabilities: [
      {
        title: 'Commands from the console',
        text: 'Run supported device commands from the web console and mobile admin app without touching the phone.',
      },
      {
        title: 'Tracked results',
        text: 'Every command gets a result (or a timeout) shown back in the console and stored in the device’s activity log.',
      },
      {
        title: 'Command via API',
        text: 'Integrations with a command-scoped API key can call the documented device command endpoint over HTTPS.',
      },
      {
        title: 'CLI parity',
        text: 'The PhoneLink CLI talks to the same relay and account, so terminal-driven operations match the console.',
      },
    ],
    mock: 'command',
    useCaseTitle: 'A phone that won’t answer',
    useCase:
      'Instead of tracking the device down, an administrator sends a supported command from the console, reads the result in the activity log, and only escalates to a site visit if the device stays silent.',
    related: [
      { href: '/platform/remote-support', label: 'Remote Support' },
      { href: '/docs?operation=sendDeviceCommand', label: 'Command endpoint in the API reference' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/platform/remote-support',
    navLabel: 'Remote Support',
    metaTitle: 'Remote Support',
    metaDescription:
      'Watch a managed phone screen live in the browser over an end-to-end encrypted session (ECDH P-256 + AES-256-GCM), with per-session screenshots and clear stream state.',
    eyebrow: 'Platform · Remote Support',
    headline: 'See what the phone sees, without being there.',
    lede: 'When a managed device shares its screen, the console mirror tab shows the live frame stream in the browser, encrypted directly between the phone and the administrator’s browser.',
    intro: [
      'Each mirror session negotiates fresh ephemeral ECDH P-256 keys between phone and browser; HKDF-SHA256 derives an AES-256 session key, and every video/audio chunk is encrypted with AES-256-GCM using a random IV and authenticated data bound to its session, kind, and sequence number. The relay forwards ciphertext and cannot decrypt the media.',
      'This protection applies to negotiated E2E sessions. The relay still sees operational metadata (device and session identifiers, timing, sizes, and sequence numbers), and legacy plaintext/JPEG streams exist for older clients. Once an E2E session is negotiated, the relay drops plaintext frames and refuses to serve the previous session’s cached frame.',
    ],
    capabilities: [
      {
        title: 'Browser-based viewing',
        text: 'Watch the shared screen in the console mirror tab, with no extra support software on the administrator’s machine.',
      },
      {
        title: 'Encrypted negotiation',
        text: 'Phone and browser negotiate an encrypted session; the relay only forwards ciphertext.',
      },
      {
        title: 'Session screenshots',
        text: 'In H.264 mode, save a canvas snapshot of the frame currently rendered in the browser. Encrypted JPEG sessions retain their latest frame for that session only. The legacy REST screen/latest endpoint returns only a cached legacy plaintext frame, if present. It does not return the E2E cache.',
      },
      {
        title: 'Clear stream state',
        text: 'Negotiating, encrypted, streaming, and no-frame states are shown explicitly, including “no screen frame cached yet” when nothing has been captured.',
      },
    ],
    mock: 'screen',
    useCaseTitle: 'Talking a user through a frozen screen',
    useCase:
      'Support asks the user to start screen sharing, confirms the exact screen they are stuck on in the mirror tab, and guides them step by step while looking at the same frame.',
    related: [
      { href: '/platform/remote-management', label: 'Remote Management' },
      { href: '/security', label: 'How screen privacy works' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/platform/application-management',
    navLabel: 'Application Management',
    metaTitle: 'Application Management',
    metaDescription:
      'Upload APKs to an immutable, checksum-recorded library, deploy versions to selected devices, and track installations and installed-app inventory.',
    eyebrow: 'Platform · Application Management',
    headline: 'Distribute and deploy Android applications.',
    lede: 'Upload APKs once, retain immutable versions with verified checksums, and deploy selected versions to individual devices or groups.',
    intro: [
      'PhoneLink’s App Library stores uploaded APKs by account visibility: private to the publishing administrator, shared with selected administrators, or available platform-wide from a Top Admin. Each package and version records its size, SHA-256 digest, signer information, release notes, and upload history.',
      'Deployments install, update, or uninstall a selected version on chosen devices immediately or at a scheduled time. Device Owner devices install silently; other devices show Android’s confirmation prompt. Progress, errors, and retries are tracked per device, and installed-app inventory shows what each device reports after deployment.',
      'Target devices need PhoneLink client 2.2.1 or newer to receive deployments. The standalone PhoneLink APK is served from `/download/phonelink.apk` when a client build has been published on the relay; otherwise, install a locally built release APK. Required-app and blocked-app enforcement policies are not currently supported.',
    ],
    capabilities: [
      {
        title: 'App uploads & publishing',
        text: 'Upload APKs through APK Hangar or the CLI, read package metadata automatically, and publish privately, to selected administrators, or platform-wide.',
      },
      {
        title: 'Immutable version history',
        text: 'Keep every versionCode with its size, SHA-256 and signer checksums, release notes, and download controls.',
      },
      {
        title: 'Scheduled deployments',
        text: 'Create install, update, or uninstall deployments for selected devices now or at a scheduled time, with cancel and retry controls.',
      },
      {
        title: 'Per-device tracking & inventory',
        text: 'Follow each target’s installation progress and errors, then refresh installed-app inventory to confirm versions and see available updates.',
      },
    ],
    mock: 'apps',
    useCaseTitle: 'A controlled fleet rollout',
    useCase:
      'An administrator uploads a new APK version, schedules its deployment to selected devices, watches each target move through downloading, verification, and installation, then confirms the reported inventory shows the new version.',
    related: [
      { href: '/platform/device-management', label: 'Device Management' },
      { href: '/platform/device-monitoring', label: 'Device Monitoring' },
      { href: '/platform/remote-management', label: 'Remote Management' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/platform/device-monitoring',
    navLabel: 'Device Monitoring',
    metaTitle: 'Device Monitoring',
    metaDescription:
      'Dashboard totals, live device status, battery and network state, last-seen times, and saved location history for your Android fleet.',
    eyebrow: 'Platform · Device Monitoring',
    headline: 'Fleet health, visible at a glance.',
    lede: 'The dashboard summarises your fleet, covering totals, online count, low batteries, and stale devices. Each device page then carries the detailed status and saved locations.',
    intro: [
      'As devices check in, the console updates their status live over the administrator connection: online state, battery level and charging state, network type, and last-seen time. The dashboard aggregates these into the numbers an administrator actually scans, including devices not seen for a week.',
      'Locations saved by a device (where location reporting is enabled on the device) are listed per device with timestamps and retained up to the server’s configured per-device limit, and are also available to integrations through the locations endpoint.',
    ],
    capabilities: [
      {
        title: 'Dashboard fleet totals',
        text: 'Total, online, offline, low-battery, and not-seen-recently counts computed from live device state.',
      },
      {
        title: 'Live status updates',
        text: 'Battery, network, and last-seen changes stream into the console as devices report them.',
      },
      {
        title: 'Saved location history',
        text: 'Per-device location lists with timestamps for the locations the device has saved.',
      },
      {
        title: 'Activity trails',
        text: 'Per-device logs of commands and events, so monitoring questions have an evidence trail.',
      },
    ],
    mock: 'monitoring',
    useCaseTitle: 'Catching a forgotten charger',
    useCase:
      'The dashboard flags phones at or below 20% battery and devices not seen for days, so an administrator can intervene before a forgotten device becomes a flat, silent one.',
    related: [
      { href: '/platform/device-management', label: 'Device Management' },
      { href: '/solutions/logistics', label: 'Logistics' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/platform/security-policies',
    navLabel: 'Security Policies',
    metaTitle: 'Security Policies',
    metaDescription:
      'Account authentication, scoped and revocable API keys, per-device reported grants, and an audit log of console and API actions.',
    eyebrow: 'Platform · Security Policies',
    headline: 'Controls you operate, evidence you can review.',
    lede: 'PhoneLink concentrates administrative control in accounts, roles, and scoped keys, and records who did what in an audit log administrators can inspect.',
    intro: [
      'Administrators sign in to the console, and integrations authenticate with Bearer API keys an administrator creates in Settings. Keys carry `devices:read` or `devices:command` scope and can expire or be revoked; a key inherits its owner’s device access and can never exceed it.',
      'Each device also reports the permissions (grants) it holds, which the console surfaces on the device security tab and in compliance views. Policy presets in the console help administrators review those reported grants fleet-wide.',
    ],
    capabilities: [
      {
        title: 'Scoped API keys',
        text: 'Read-only or command keys with expiry and revocation, created and managed in console Settings.',
      },
      {
        title: 'Reported device grants',
        text: 'Review the permissions each device reports from its security tab and compliance views.',
      },
      {
        title: 'Role separation',
        text: 'Administrators manage their own fleets; the server’s top admin account oversees the whole server.',
      },
      {
        title: 'Audit log',
        text: 'Console and API-key actions are recorded with attribution and available to administrators.',
      },
    ],
    mock: 'policies',
    useCaseTitle: 'Reviewing a fleet before an audit',
    useCase:
      'An administrator opens Policies, checks which devices report missing grants, follows up with the owners, and exports the picture from the audit log when asked who changed what.',
    related: [
      { href: '/security', label: 'Security overview' },
      { href: '/platform/remote-management', label: 'Remote Management' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
];

export const SOLUTION_PAGES: FeaturePageData[] = [
  {
    path: '/solutions/enterprise',
    navLabel: 'Enterprise',
    metaTitle: 'Enterprise Android Device Management',
    metaDescription:
      'Run PhoneLink on your own Linux server and let your IT team operate the whole Android fleet from one administrator account.',
    eyebrow: 'Solutions · Enterprise',
    headline: 'One server, one console, the whole fleet.',
    lede: 'PhoneLink is built for organisations that want their device fleet under their own roof: you operate the relay server, your team administers devices from the browser.',
    intro: [
      'An IT team runs the PhoneLink relay on a Linux server it controls, then operates the fleet from the web console, the mobile admin app, or the CLI, all talking to the same account and devices. Open registration can be closed by the server operator once the team’s accounts exist.',
      'Devices are enrolled to the organisation’s administrator account, so phones can be handed between staff without losing their place in the fleet, and every command lands in a per-device activity trail.',
    ],
    capabilities: [
      {
        title: 'Self-operated relay',
        text: 'The server runs where you put it, following the deployment documentation for your environment.',
      },
      {
        title: 'Team accounts, separate fleets',
        text: 'Each administrator sees the devices paired to their account; the top admin oversees the server.',
      },
      {
        title: 'Browser, mobile, and CLI',
        text: 'The same fleet is administrable from the web console, the mobile admin app, and the terminal.',
      },
      {
        title: 'Recorded operations',
        text: 'Commands and sign-in activity are attributed in logs, per device and server-wide for the top admin.',
      },
    ],
    mock: 'devices',
    useCaseTitle: 'A small IT team, many phones',
    useCase:
      'Two administrators share responsibility for a few hundred phones: each sees their own enrolled devices, and the top admin account keeps the server-wide view for escalations.',
    related: [
      { href: '/platform/device-management', label: 'Device Management' },
      { href: '/security', label: 'Security overview' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/solutions/retail',
    navLabel: 'Retail & POS',
    metaTitle: 'Android Device Management for Retail',
    metaDescription:
      'Keep in-store Android devices visible and reachable: status, battery, saved locations, and recorded commands from one console.',
    eyebrow: 'Solutions · Retail & POS',
    headline: 'In-store phones you can actually see.',
    lede: 'Shared and fixed Android devices in stores stay enrolled to one account, so head office can check status and reach a device without visiting the shop floor.',
    intro: [
      'Store devices enrolled to a central administrator account report status, battery, and network as they check in. From the console, staff can identify which phones are online, chase the ones running low, and send supported commands, recorded in each device’s activity log.',
      'Where devices save locations, head office can review the saved location history per device. PhoneLink makes no retail-specific compliance claims; it provides the visibility and command trail described here.',
    ],
    capabilities: [
      {
        title: 'Store device visibility',
        text: 'Online state, battery, and last-seen for every enrolled in-store device.',
      },
      {
        title: 'Reach the device',
        text: 'Send supported commands from the console or a scoped API key instead of calling the store.',
      },
      {
        title: 'Shared-device continuity',
        text: 'Devices stay enrolled to the store or company account across staff changes.',
      },
      {
        title: 'A trail per device',
        text: 'Activity logs show what was run on each phone and when.',
      },
    ],
    mock: 'monitoring',
    useCaseTitle: 'Monday-morning store check',
    useCase:
      'Before opening, operations scans the dashboard for offline or low-battery store phones and follows up only with the stores that need attention.',
    related: [
      { href: '/platform/device-monitoring', label: 'Device Monitoring' },
      { href: '/platform/remote-management', label: 'Remote Management' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/solutions/logistics',
    navLabel: 'Logistics',
    metaTitle: 'Android Fleet Visibility for Logistics',
    metaDescription:
      'Follow enrolled driver and warehouse phones with last-seen status, saved location history, and per-device activity logs.',
    eyebrow: 'Solutions · Logistics',
    headline: 'Where are the phones, and are they connected?',
    lede: 'For fleets carried with the job, PhoneLink shows last-seen state and the locations devices have saved, per device, in one console.',
    intro: [
      'Driver and warehouse phones enrolled to an operations account check in with status, battery, and network. The dashboard surfaces devices that have gone quiet, and each device page lists the locations it has saved with timestamps.',
      'PhoneLink reports what devices send: saved locations and last-seen times are historical records of device reports, presented for operational follow-up rather than live tracking claims.',
    ],
    capabilities: [
      {
        title: 'Last-seen and status',
        text: 'See when each device last checked in, its battery, and its network at that moment.',
      },
      {
        title: 'Saved location history',
        text: 'Per-device lists of saved locations, also available through the locations API endpoint.',
      },
      {
        title: 'Stale-device flags',
        text: 'Dashboard counts for devices not seen recently, so silent phones stand out.',
      },
      {
        title: 'Per-device activity',
        text: 'Commands and events recorded against each device for later questions.',
      },
    ],
    mock: 'location',
    useCaseTitle: 'The phone that stopped reporting',
    useCase:
      'A driver’s phone drops off the dashboard. Operations opens the device page, checks the last saved location and last-seen time, and decides whether to call the driver or dispatch a replacement.',
    related: [
      { href: '/platform/device-monitoring', label: 'Device Monitoring' },
      { href: '/platform/remote-management', label: 'Remote Management' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
  {
    path: '/solutions/field-operations',
    navLabel: 'Field Operations',
    metaTitle: 'Android Device Management for Field Operations',
    metaDescription:
      'Shared field phones stay enrolled to one account across shifts, with fleet status, commands, and an activity trail from the browser console.',
    eyebrow: 'Solutions · Field Operations',
    headline: 'Phones that change hands, fleets that don’t blink.',
    lede: 'Crews share devices, shifts rotate, and phones get handed over. PhoneLink keeps them enrolled to your operation’s account with status visible from the browser.',
    intro: [
      'Field phones enrolled to a company administrator account remain in the fleet as they move between staff and sites. Supervisors check the dashboard for online and low-battery devices, then open individual devices for location history, files, and activity.',
      'When something needs attention on a specific phone, supported commands can be sent from the console and the result is recorded against that device. That is useful when the next crew inherits the same handset.',
    ],
    capabilities: [
      {
        title: 'Shift-proof enrollment',
        text: 'Devices stay on the company account as they are handed between crew members.',
      },
      {
        title: 'Supervisor dashboard',
        text: 'Fleet totals with low-battery and not-seen-recently flags for start-of-shift checks.',
      },
      {
        title: 'Per-device records',
        text: 'Files, saved locations, and activity are organised by device, not by who held it last.',
      },
      {
        title: 'Recorded commands',
        text: 'Actions taken on a shared phone are attributable in its activity log.',
      },
    ],
    mock: 'audit',
    useCaseTitle: 'Shift handover',
    useCase:
      'The incoming crew lead opens the console, confirms every shared phone is online and charged enough for the shift, and reviews what was run on the handsets overnight.',
    related: [
      { href: '/platform/device-enrollment', label: 'Device Enrollment' },
      { href: '/platform/device-monitoring', label: 'Device Monitoring' },
      { href: '/request-demo', label: 'Book a walkthrough' },
    ],
  },
];

export const MARKETING_ROUTES: string[] = [
  '/',
  '/platform',
  ...PLATFORM_PAGES.map((p) => p.path),
  '/solutions',
  ...SOLUTION_PAGES.map((p) => p.path),
  '/security',
  '/pricing',
  '/resources',
  '/resources/guides',
  '/resources/faq',
  '/request-demo',
];

export interface GuideCard {
  tag: string;
  title: string;
  text: string;
  href: string;
  linkLabel: string;
}

export const GUIDES: GuideCard[] = [
  {
    tag: 'Console',
    title: 'Create and scope an API key',
    text: 'Sign in, open Settings, create a Developer API Key, choose devices:read or devices:command scope and an expiry, and copy the secret once.',
    href: '/console/settings',
    linkLabel: 'Open console Settings',
  },
  {
    tag: 'API',
    title: 'List your managed devices',
    text: 'Call GET /api/devices with a read-scoped key to list the devices your account can see, with status included.',
    href: '/docs?operation=listDevices',
    linkLabel: 'Open the listDevices operation',
  },
  {
    tag: 'API',
    title: 'Inspect one device',
    text: 'GET /api/devices/{deviceId} returns one managed device by ID. It is the same record the console device page shows.',
    href: '/docs?operation=getDevice',
    linkLabel: 'Open the getDevice operation',
  },
  {
    tag: 'API',
    title: 'Send a device command',
    text: 'POST /api/devices/{deviceId}/command runs a supported command with a command-scoped key and returns the device’s result.',
    href: '/docs?operation=sendDeviceCommand',
    linkLabel: 'Open the sendDeviceCommand operation',
  },
  {
    tag: 'Console',
    title: 'Enroll a new phone',
    text: 'From Enrollment, create an admin invite or accept a pairing claim, then confirm the device appears in your fleet list.',
    href: '/console/enroll',
    linkLabel: 'Open Enrollment',
  },
];

export interface Faq {
  q: string;
  a: string;
}

export const FAQS: Faq[] = [
  {
    q: 'How does a phone join PhoneLink?',
    a: 'An administrator creates an invite or accepts a pairing claim from the console Enrollment page. The Android device then reports to that administrator’s account on your relay server and appears in the fleet list with its model, battery, and network state.',
  },
  {
    q: 'Who can see a managed device?',
    a: 'Only the administrator account the device was claimed by. The server operator’s top admin account additionally oversees the whole server. API keys inherit their owner’s device access and cannot exceed it.',
  },
  {
    q: 'Do we host PhoneLink ourselves?',
    a: 'Yes. PhoneLink runs as a relay server operated by your organisation, with the web console, mobile admin app, and CLI connecting to it. Deployment follows the project’s server documentation.',
  },
  {
    q: 'Can our own systems integrate with PhoneLink?',
    a: 'Yes, over HTTPS. Administrators create API keys with devices:read or devices:command scope in console Settings, and integrations call the documented endpoints with a Bearer key. See the API reference for the current surface.',
  },
  {
    q: 'What can we see on each device?',
    a: 'Status, battery, network, and last-seen time; saved locations the device has reported; files and activity views; and the permissions (grants) the device reports. Screen sharing shows the latest frame when a device is sharing.',
  },
  {
    q: 'Can registration be closed on our server?',
    a: 'Yes. The server operator can disable open registration in server configuration once administrator accounts exist, so only intended accounts can sign up.',
  },
  {
    q: 'How is pricing structured?',
    a: 'PhoneLink uses quote-based enterprise pricing that depends on fleet size and requirements rather than public subscription tiers. See the Pricing page and talk to sales for a quote.',
  },
];
