---
version: 1
slug: "app-console-devices-id-security-page-tsx-ee7df8e5"
primary_target: "web-next/src/app/console/devices/[id]/security/page.tsx"
related_targets: []
---

Scope: device Security & Policies tab at `/console/devices/[id]/security`. Visitor mode: Operate. User: fleet administrator securing one paired phone. Job: review reported posture, set lock rules and PIN, apply Device Owner policies, send a toast, power actions, and factory wipe behind confirmation. Constraints: keep every existing command, handler, and confirmation; console tokens/components only; dark and light modes; small-screen rows stack or scroll, never crush.

## Direction contract

THESIS: One calm security desk per phone — posture first, then grouped actions in reading order — instead of equal boxes where a toast looks as consequential as a factory wipe.

OWN-WORLD: The established console world, restrained: tinted neutrals and PhoneLink blue from DESIGN.md tokens, semantic green/amber/red only for status and danger, shared buttons/fields/grant pills. No new identity, no decoration.

STORY: The admin lands, sees grant posture and live Device Owner status, sets lock rules or a PIN, applies restrictions, reads the provisioning command or audit log when needed, and finds wipe isolated at the bottom behind its typed confirmation.

FIRST VIEWPORT: Below the device header and tabs: a Posture panel (grant pills + live DPC status with Refresh), then the Screen lock panel with label-left/control-right rows. Device Owner policies follow; Power and the danger zone close the page.

FORM: User-confirmed structure — grouped panels, separate danger zone, keep every existing action. `seed: none (pinned)`.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
