---
name: PhoneLink
description: Device administration and developer integration for PhoneLink-managed Android devices.
colors:
  admin-ground: "#0b0e13"
  admin-sidebar: "#10141b"
  admin-surface: "#151a22"
  admin-input: "#1c222c"
  admin-border: "#26303d"
  admin-text: "#e8eaee"
  admin-muted: "#9aa3ae"
  admin-blue: "#3d8bff"
  portal-ground: "#f6f8fa"
  portal-paper: "#ffffff"
  portal-ink: "#17212b"
  portal-text: "#263545"
  portal-muted: "#5d6b79"
  portal-border: "#e2e8ee"
  portal-blue: "#2f6ec4"
  portal-primary: "#226bbd"
  docs-panel: "#101725"
  docs-panel-surface: "#141e2e"
  docs-panel-line: "#2c3748"
  docs-line: "#e4e8ed"
  docs-text: "#273443"
  docs-muted: "#657280"
  docs-blue: "#3376c2"
  status-get: "#087c4e"
  status-get-bg: "#dff5e9"
  status-post: "#ab5a11"
  status-post-bg: "#fff0dc"
  status-update: "#1d65b2"
  status-update-bg: "#e4f0ff"
  status-delete: "#b23131"
  status-delete-bg: "#ffebeb"
  action-violet: "#6859ed"
  status-success: "#34c759"
  status-warning: "#f5a623"
  status-error: "#ff453a"
typography:
  display:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "clamp(2.25rem, 5vw, 3.625rem)"
    fontWeight: 680
    lineHeight: 1.08
    letterSpacing: "-0.047em"
  headline:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "clamp(1.5625rem, 2.4vw, 1.9375rem)"
    fontWeight: 650
    lineHeight: 1.15
    letterSpacing: "-0.035em"
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "10px"
    fontWeight: 650
    lineHeight: 1.4
rounded:
  sm: "4px"
  md: "7px"
  lg: "10px"
  xl: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "14px"
  lg: "22px"
  xl: "32px"
components:
  portal-primary-button:
    backgroundColor: "{colors.portal-primary}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "9px 16px"
  docs-try-button:
    backgroundColor: "{colors.action-violet}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "0 13px"
  docs-code-panel:
    backgroundColor: "{colors.docs-panel-surface}"
    textColor: "#dbe4ef"
    rounded: "{rounded.lg}"
  method-get:
    backgroundColor: "{colors.status-get-bg}"
    textColor: "{colors.status-get}"
    rounded: "{rounded.sm}"
    padding: "3px 7px"
  method-post:
    backgroundColor: "{colors.status-post-bg}"
    textColor: "{colors.status-post}"
    rounded: "{rounded.sm}"
    padding: "3px 7px"
---

# Design System: PhoneLink

## Overview

**Creative North Star: “The Honest Reference”**

PhoneLink has two connected interface contexts. The administration console remains a dark, dense operating surface for managing a fleet. The public developer portal is a light reference surface framed by a searchable navigation rail and paired with dark request/response panels. Both use a restrained blue identity; endpoint method and result colors carry meaning rather than decoration.

The public portal follows the user-provided three-column API reference composition: searchable endpoint navigation on the left, endpoint detail in the center, and request/response tooling on the right. The reference stays factual: document implemented routes and commands, surface authentication and command restrictions, and do not imply that planned notifications, webhooks, or screen-streaming APIs are already available.

**Key Characteristics:**
- Keep the administration console and developer portal visually distinct but recognizably PhoneLink.
- Let endpoints, parameters, examples, and responses lead the reading order.
- Keep credentials out of URLs, generated samples, and browser persistence.

## Colors

The administration console uses a near-black slate base. The developer portal uses cool light neutrals with blue navigation, semantic HTTP badges, and deep navy code panels.

### Primary
- **Portal blue** (`#2f6ec4`): Links, portal navigation, and the primary action on the public developer surfaces.
- **Admin blue** (`#3d8bff`): Existing administration console emphasis and selected states.
- **Portal primary** (`#226bbd`): Filled actions on the developer hub and API entry page.
- **Reference blue** (`#3376c2`): Active links and navigation inside the API reference.

### Secondary
- **Try-it violet** (`#6859ed`): The API reference’s focused Try It action.

### Neutral
- **Admin ground** (`#0b0e13`): Existing dashboard page ground.
- **Admin surface** (`#151a22`): Existing dashboard cards.
- **Portal ground** (`#f6f8fa`): Public developer pages.
- **Portal paper** (`#ffffff`): Reading column and navigation surfaces.
- **Portal ink** (`#17212b`) and **portal text** (`#263545`): Headings and main public-page copy.
- **Portal muted** (`#5d6b79`): Secondary public-page copy.
- **Portal border** (`#e2e8ee`): Dividers, parameter rows, and surface boundaries.
- **Reference text** (`#273443`), **muted text** (`#657280`), and **reference line** (`#e4e8ed`): Endpoint reading and its dividers.
- **Docs panel** (`#101725`), **code panel** (`#141e2e`), and **panel line** (`#2c3748`): The request/response rail, its individual code panels, and their borders.
- **GET green** (`#087c4e`) on **mint** (`#dff5e9`): GET method badge.
- **POST amber** (`#ab5a11`) on **pale amber** (`#fff0dc`): POST method badge.
- **Update blue** (`#1d65b2`) on **pale blue** (`#e4f0ff`), and **delete red** (`#b23131`) on **pale red** (`#ffebeb`): PATCH/PUT and DELETE method badges.
- **Success green** (`#34c759`), **warning amber** (`#f5a623`), and **error red** (`#ff453a`): Existing console status colors.

**The Method Color Rule.** HTTP method colors identify method type; never use them as a substitute for response status or command permission.

## Typography

**Display Font:** system-ui, -apple-system, “Segoe UI”, Roboto, Arial, sans-serif  
**Body Font:** system-ui, -apple-system, “Segoe UI”, Roboto, Arial, sans-serif  
**Label/Mono Font:** ui-monospace, SFMono-Regular, Menlo, Consolas, monospace

**Character:** Compact interface sans-serif for navigation and reading, with monospace reserved for routes, fields, code, and measured values.

### Hierarchy
- **Display** (680, `clamp(2.25rem, 5vw, 3.625rem)`, 1.08): Developer overview title.
- **Headline** (650, `clamp(1.5625rem, 2.4vw, 1.9375rem)`, 1.15): Endpoint and page titles.
- **Title** (640, 16px, 1.3): Reference sections and operational section headings.
- **Body** (400, 13px, 1.65): Endpoint descriptions and explanatory copy.
- **Label** (650, 10px, 1.4): Method labels, status labels, and compact metadata.

## Layout

The existing administrator console keeps its two-column shell and 238px sidebar. The public developer pages use a centered reading width up to 1240px. The API reference is a viewport-filling three-column layout: a 244px endpoint rail, a flexible reading column, and a 35vw request/response rail. At 901–1180px, the three columns tighten; below 900px the endpoint rail becomes a drawer. Below 820px the reference becomes a single column and Request/Response switch between panels. The supplied 964×695 reference viewport retains all three columns.

## Elevation & Depth

The public pages are mostly flat, separated by full-width rules and cool surface changes. Dark request and response panels use a restrained ambient shadow to distinguish the interactive workspace. The administration console uses its existing borders and tonal layering; do not add decorative glow.

## Shapes

Portal controls use small, functional corners (4–7px). Larger cards and code panels use 9–12px radii. Method badges remain compact, rectangular labels. Use full borders and surface tints for callouts instead of one-sided accent bars.

## Components

### Buttons
- **Primary portal action:** Blue fill, white text, 7px radius, 9px × 16px padding.
- **Try It:** Violet fill, white text, compact height; active state must be visible and move focus to request parameters or credentials.
- **Secondary:** White or transparent surface with a full neutral border.

### Chips
- **HTTP methods:** GET uses green, POST amber, and other methods use their semantic blue/red styles. Keep labels uppercase and monospace.
- **Command availability:** Green indicates an API-key command is allowed with `devices:command`; amber indicates a command blocked for API keys.

### Cards / Containers
- **Developer example:** Deep navy request sample with a full border and modest ambient shadow.
- **Reference panels:** Light reading sections use full neutral borders; request and response use separate dark panels.
- **Administration surfaces:** Retain existing dark cards and console borders.

### Inputs / Fields
- **Portal fields:** White or lightly tinted background, full neutral stroke, compact radius, and visible blue focus ring.
- **Try It credential:** Password input; keep the key only in page memory and send it only in the Authorization header.
- **Request body editor:** Monospace JSON with a resizable field and visible focus state.

### Navigation
- **Developer portal:** Horizontal top navigation on landing and API entry pages.
- **API reference:** Searchable left endpoint rail, method badges, active endpoint tint, and a mobile drawer.
- **Administration:** Preserve the existing authenticated dashboard navigation.

### Icons
- **Public developer portal:** Use the shared, stroke-consistent inline SVG icon set for arrows, search, menu, play, completion, disclosure, and refresh states.
- **Meaning:** Keep icons small and paired with visible action labels; do not make a glyph carry an action by itself.

## Do's and Don'ts

### Do:
- **Do** show the real method, path, required scope, parameters, body, responses, and errors for each documented operation.
- **Do** label cached legacy screen-frame behavior separately from session streaming.
- **Do** keep “Try It” credentials in memory only, use HTTPS for API keys, and include only `$TOKEN` placeholders in generated code.
- **Do** preserve the light reading column and dark request/response panels shown in the supplied reference.

### Don't:
- **Don't** reuse Medusa branding, logos, or proprietary copy.
- **Don't** use Unicode characters or emoji as action icons on the public developer surfaces.
- **Don't** invent endpoints for Notifications, Events/Webhooks, or public screen streaming.
- **Don't** describe an API-key-blocked command as available to a command-scoped key.
- **Don't** put API credentials in URLs, generated examples, local storage, or session storage.
