#!/bin/sh
# certbot manual-cleanup hook: remove the DuckDNS TXT challenge record.
set -eu

ENV_FILE="${DDNS_ENV_FILE:-/etc/phonelink/ddns.env}"
[ -f "$ENV_FILE" ] || exit 0
# shellcheck disable=SC1090
. "$ENV_FILE"
[ -n "${DUCKDNS_TOKEN:-}" ] || exit 0
[ -n "${DUCKDNS_DOMAIN:-}" ] || exit 0

curl -fsS --max-time 20 \
  "https://www.duckdns.org/update?domains=${DUCKDNS_DOMAIN}&token=${DUCKDNS_TOKEN}&txt=" >/dev/null || true
