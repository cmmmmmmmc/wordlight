#!/bin/bash
# Keep a public tunnel to the local Wordlight dev server alive.
#
# Anonymous trycloudflare quick tunnels get reaped and the old hostname stops
# resolving, so something has to re-provision them. Two details matter:
#
#   * This VM's resolver lags behind newly created tunnel hostnames, so a plain
#     curl failure is NOT proof the tunnel is dead. We require several
#     consecutive failures, and count a 5xx from Cloudflare's edge as "the
#     tunnel answered", before reaping.
#   * Quick tunnels are rate limited (HTTP 429). Re-provisioning in a tight
#     loop burns the quota and then nothing works, so failed provisioning backs
#     off exponentially.
#
# Current URL is written to /tmp/tunnel-url.txt.
#
#   bash tools/tunnel.sh [port]
set -u

PORT="${1:-4173}"
BIN=/tmp/cloudflared
URL_FILE=/tmp/tunnel-url.txt
LOG=/tmp/tunnel-supervisor.log
FAILS_BEFORE_RECYCLE=5

if [ ! -x "$BIN" ]; then
  curl -sSL -o "$BIN" \
    https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
  chmod +x "$BIN"
fi

log() { echo "$(date -u +%FT%TZ) $*" >> "$LOG"; }

log "supervisor: watching http://127.0.0.1:$PORT"
backoff=20

while true; do
  attempt_log=$(mktemp)
  "$BIN" tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate > "$attempt_log" 2>&1 &
  pid=$!

  url=""
  for _ in $(seq 1 40); do
    if grep -q '429' "$attempt_log" 2>/dev/null; then break; fi
    if grep -q 'Registered tunnel connection' "$attempt_log" 2>/dev/null; then
      url=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$attempt_log" | head -1)
      [ -n "$url" ] && break
    fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done

  if [ -z "$url" ]; then
    kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; rm -f "$attempt_log"
    log "provision failed, retrying in ${backoff}s (429 = 限流)"
    sleep "$backoff"
    backoff=$(( backoff * 2 > 300 ? 300 : backoff * 2 ))
    continue
  fi

  echo "$url" > "$URL_FILE"
  log "up $url"
  backoff=20
  fails=0

  while kill -0 "$pid" 2>/dev/null; do
    sleep 30
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 12 "$url/" 2>/dev/null)
    case "$code" in
      200|206|5*) fails=0 ;;
      *) fails=$(( fails + 1 )) ;;
    esac
    if [ "$fails" -ge "$FAILS_BEFORE_RECYCLE" ]; then
      log "unhealthy after $fails probes (last=$code) $url"
      kill "$pid" 2>/dev/null
      break
    fi
  done

  wait "$pid" 2>/dev/null
  rm -f "$attempt_log"
  sleep 10
done
