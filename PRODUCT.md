# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

PhoneLink administrators manage paired Android devices. External developers and businesses may integrate their own systems with devices managed by a PhoneLink administrator.

## Product Purpose

PhoneLink provides Android device management through a relay, browser dashboard, mobile administrator app, and CLI. Its HTTP API lets authorized integrations read managed-device information and submit supported device commands.

## Positioning

Developer access is tied to the PhoneLink administrator who owns the managed devices. API keys have explicit read or command scopes; they are not unrestricted account sessions.

## Operating Context

Devices are paired to an administrator and communicate with the PhoneLink relay. Developers use HTTPS requests with a Bearer API key. Administrators create, inspect, expire, and revoke API keys from the web console Settings page.

## Capabilities and Constraints

- The current HTTP API includes device listing and detail, locations, command logs, cached screen-frame retrieval, and command dispatch.
- API keys support `devices:read` and `devices:command`; command scope also grants read access.
- API keys are tenant-scoped to their owner. A Top Admin key can access the server fleet.
- API keys cannot use account-management, pairing, top-admin, or device unlink/reassignment operations. Destructive and sensitive commands are blocked for API keys.
- The public developer documentation must reflect implemented backend routes and Android command handlers. Notifications, webhooks, and public screen-streaming sessions are not available API features.
- API routes use the existing `/api/...` paths; `GET /api/info` reports API major version `2`. There is no `/v2` path prefix.

## Brand Commitments

The public developer experience is PhoneLink-branded and should communicate clean, security-conscious device integration. Do not describe PhoneLink as “professional” or make unsupported security, compliance, customer, pricing, or performance claims. The user-provided `image.png` and Medusa API Reference are binding layout/UX references for API documentation; do not reuse their logos, brand assets, or proprietary copy.

## Evidence on Hand

- Existing backend route handlers and Android command dispatcher are the authority for supported API behavior.
- `image.png` is the user-provided visual reference for the documentation layout.
- The OpenAPI specification lives at `web-next/public/openapi.json` and drives the interactive reference. Keep it aligned with the actual route handlers and Android command handler.
- No published notifications, webhooks, developer SDKs, pricing, customer testimonials, or compliance certifications are established by this brief.

## Product Principles

- Show only implemented API behavior as available.
- Make authentication scope and command restrictions visible before execution.
- Keep API credentials out of URLs, generated source examples, and browser persistence.
- Preserve tenant boundaries between administrator accounts.
