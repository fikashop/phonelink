---
version: 1
slug: "web-next-src-app-docs-page-tsx"
primary_target: "web-next/src/app/docs/page.tsx"
related_targets: ["web-next/src/app/developers/page.tsx","web-next/src/app/api/page.tsx"]
---

Scope: public developer hub at `/developers`, API entry at `/api`, and interactive reference at `/docs`. Visitor mode: Read for the reference, with a concise integration landing page. Users: developers and businesses integrating their systems with a PhoneLink-managed Android fleet. Keep the existing authenticated administration platform intact.

## Direction contract

THESIS: Show the real API at work: searchable endpoints in a familiar reference layout, with editable requests and inspectable responses beside the documentation.

OWN-WORLD: PhoneLink’s restrained security palette frames the document: a light navigation rail and reading canvas, PhoneLink blue for navigation, method-specific badges, and deep navy request/response panels. Use PhoneLink naming and marks only; no Medusa assets or copy.

STORY: A developer finds an implemented endpoint, sees its required scope and actual schema, pastes a developer key for this page session, then runs a request and inspects its HTTP status and JSON response. A key never enters a URL, generated snippet, or browser storage.

FIRST VIEWPORT: On desktop, a searchable endpoint rail fills the left column; the selected method, path, description, auth, parameters, body editor, and response contract occupy the center; sticky dark Request and Response panels fill the right. Open the command endpoint with the `ring` example selected. On mobile, navigation becomes a drawer and Request/Response become switchable panels below the reference.

FORM: User-pinned whole direction, based on the quoted instruction “the exactly appearance i want is @image.png”; three-column API reference with a searchable left rail, endpoint documentation in the center, and dark request/response panels on the right. `seed: none (pinned)`. Extend the same restrained developer-facing frame to `/developers` and `/api`.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
