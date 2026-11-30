#!/bin/bash
# Keep a public tunnel to the local Wordlight dev server alive.
#
# Anonymous tunnels (trycloudflare quick tunnels) get reaped after a while and
# the old hostname stops resolving, so a supervisor is the only way to keep a
# link usable. Every successful start writes the current URL to /tmp/tunnel-url.txt.
#
#   bash tools/tunnel.sh [port]
set -u

PORT="${1:-4173}"
BIN=/tmp/cloudflared
URL_FILE=/tmp/tunnel-url.txt
LOG=/tmp/tunnel-supervisor.log

if [ ! -x "$BIN" ]; then
  curl -sSL -o "$BIN" \
    https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
  chmod +x "$BIN"
fi

echo "supervisor: watching http://127.0.0.1:$PORT" >> "$LOG"

while true; do
  attempt_log=$(mktemp)
  "$BIN" tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate > "$attempt_log" 2>&1 &
  pid=$!

  url=""
  for _ in $(seq 1 40); do
    [ -n "$url" ] && break
    if grep -q 'Registered tunnel connection' "$attempt_log" 2>/dev/null; then
      url=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$attempt_log" | head -1)
    fi
    if grep -q '429' "$attempt_log" 2>/dev/null; then
      break
    fi
    sleep 1
  done

  if [ -n "$url" ]; then
    echo "$url" > "$URL_FILE"
    echo "$(date -u +%FT%TZ) up $url" >> "$LOG"
    # reap ourselves if the link stops answering, so the loop can re-provision
    while kill -0 "$pid" 2>/dev/null; do
      sleep 30
      code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 12 "$url/" 2>/dev/null)
      if [ "$code" != "200" ]; then
        echo "$(date -u +%FT%TZ) unhealthy $code $url" >> "$LOG"
        kill "$pid" 2>/dev/null
        break
      fi
    done
    wait "$pid" 2>/dev/null
  else
    kill "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
    echo "$(date -u +%FT%TZ) provision failed (可能被限流)" >> "$LOG"
  fi

  rm -f "$attempt_log"
  sleep 20
done
