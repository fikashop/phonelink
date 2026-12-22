#!/bin/sh
# Update the DuckDNS record with this PC's current public IPv4 when it changes.
# Config: /etc/phonelink/ddns.env with DUCKDNS_TOKEN and DUCKDNS_DOMAIN
# (subdomain only, e.g. phonelink). Run by phonelink-ddns.timer.
set -eu

ENV_FILE="${DDNS_ENV_FILE:-/etc/phonelink/ddns.env}"
STATE_FILE="${DDNS_STATE_FILE:-/run/phonelink-ddns/last-ip}"

[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }
# shellcheck disable=SC1090
. "$ENV_FILE"
: "${DUCKDNS_TOKEN:?DUCKDNS_TOKEN not set}"
: "${DUCKDNS_DOMAIN:?DUCKDNS_DOMAIN not set}"

IP="$(curl -fsS -4 --max-time 15 https://ifconfig.me || curl -fsS -4 --max-time 15 https://api.ipify.org)"
case "$IP" in
  *.*.*.*) ;;
  *) echo "invalid public IP: $IP" >&2; exit 1 ;;
esac

mkdir -p "$(dirname "$STATE_FILE")"
if [ -f "$STATE_FILE" ] && [ "$(cat "$STATE_FILE")" = "$IP" ]; then
  exit 0
fi

RESP="$(curl -fsS --max-time 15 "https://www.duckdns.org/update?domains=${DUCKDNS_DOMAIN}&token=${DUCKDNS_TOKEN}&ip=${IP}")"
case "$RESP" in
  OK*) printf '%s' "$IP" > "$STATE_FILE"; echo "duckdns: ${DUCKDNS_DOMAIN} -> ${IP}" ;;
  *) echo "duckdns update failed: $RESP" >&2; exit 1 ;;
esac
