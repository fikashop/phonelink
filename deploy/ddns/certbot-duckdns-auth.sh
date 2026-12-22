#!/bin/sh
# certbot manual-auth hook for DuckDNS DNS-01 challenges.
# Uses CERTBOT_DOMAIN / CERTBOT_VALIDATION provided by certbot.
set -eu

ENV_FILE="${DDNS_ENV_FILE:-/etc/phonelink/ddns.env}"
[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }
# shellcheck disable=SC1090
. "$ENV_FILE"
: "${DUCKDNS_TOKEN:?DUCKDNS_TOKEN not set}"
: "${DUCKDNS_DOMAIN:?DUCKDNS_DOMAIN not set}"
: "${CERTBOT_VALIDATION:?CERTBOT_VALIDATION not set}"

curl -fsS --max-time 20 \
  "https://www.duckdns.org/update?domains=${DUCKDNS_DOMAIN}&token=${DUCKDNS_TOKEN}&txt=${CERTBOT_VALIDATION}" >/dev/null
# Give the TXT record time to propagate before certbot asks Let's Encrypt.
sleep "${DDNS_PROPAGATION_SECONDS:-60}"
