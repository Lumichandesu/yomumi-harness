#!/usr/bin/env bash
# Alpha gate watcher (read-only). Every 5 minutes it reads the yomumi-api request log for /api/alpha/*
# (time, method, path, status and latency only: never an IP, cookie, code or user data) and exits at the
# first sign that an invitee was blocked or bounced to Coming Soon, which wakes the lead session:
#   - any 429 or 5xx answer on /api/alpha/*
#   - a session check of 2.0 s or more (the yomumi-alpha Worker gives up at 2.5 s)
#   - 2 or more failed redemptions in one window
#   - 6 failed log reads in a row (the watcher itself would be blind)
# Otherwise it runs until the deadline, then prints the totals. Each round rewrites a one-line status file
# whose first field is the time of the last round, so a stale file means the watcher is not running.
# Owner request 2026-12-11 (after the PC hung): keep a watcher on the Alpha gate through W2.
# Test one window now: WATCH_ONCE=1 WATCH_SINCE=2026-12-11T02:40:00Z WATCH_STATUS=/tmp/s.txt bash watch-alpha-gate.sh
PROJ=gen-lang-client-0731187561
DEADLINE=${WATCH_UNTIL:-2026-12-15T02:00:00Z}   # Tue 15 Dec 11:00 JST
STATUS=${WATCH_STATUS:-/d/Projects/.tmp/alpha-invite-v10/gate-watch-status.txt}
UNTIL=$(date -u -d "$DEADLINE" +%s) || exit 1
SINCE=${WATCH_SINCE:-$(date -u -d '-2 min' +%Y-%m-%dT%H:%M:%SZ)}
START=$SINCE
ROUNDS=0; FAILS=0; T_CHECKS=0; T_403=0; T_ROK=0; T_RBAD=0
totals() { echo "since $START: rounds $ROUNDS, session checks $T_CHECKS (403: $T_403), redeem ok $T_ROK, redeem failed $T_RBAD"; }
status() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1; $(totals)" > "$STATUS"; }
status "started"
while [ "$(date -u +%s)" -lt "$UNTIL" ]; do
  [ -n "$WATCH_ONCE" ] || sleep 300
  END=$(date -u -d '-2 min' +%Y-%m-%dT%H:%M:%SZ)   # 2-minute lag, so entries that reach the log late are not skipped
  if ! OUT=$(gcloud logging read --project="$PROJ" "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"yomumi-api\" AND httpRequest.requestUrl:\"/api/alpha/\" AND timestamp>=\"$SINCE\" AND timestamp<\"$END\"" --limit=5000 --format='value(timestamp,httpRequest.requestMethod,httpRequest.requestUrl,httpRequest.status,httpRequest.latency)' 2>/dev/null); then
    FAILS=$((FAILS + 1))
    if [ "$FAILS" -ge 6 ] || [ -n "$WATCH_ONCE" ]; then
      echo "ALERT: $FAILS failed log reads in a row (gcloud); the watcher is blind since $SINCE"; totals
      status "STOPPED: log reads failing"; exit 3
    fi
    continue
  fi
  FAILS=0; ROUNDS=$((ROUNDS + 1))
  STATS=$(printf '%s\n' "$OUT" | sed -E 's#https?://[^/[:space:]]+##; s#\?[^[:space:]]*##' | awk -F'\t' '
    NF >= 4 {
      l = $5; sub(/s$/, "", l); l += 0; s = $4 + 0; e = ""
      if (s == 429 || s >= 500) { bad++; e = "status" }
      if ($3 ~ /\/alpha\/session$/) { checks++; if (s == 403) f403++; if (l >= 2.0) { slow++; e = e " slow " l "s" } }
      if ($3 ~ /\/alpha\/invitation\/redeem$/) { if (s >= 200 && s < 300) rok++; else { rbad++; if (e == "") e = "redeem failed" } }
      if (e != "") ev = ev "\n" substr($1, 6, 14) "Z " $2 " " $3 " " s " " e
    }
    END { printf "%d %d %d %d %d %d%s\n", checks, f403, rok, rbad, bad, slow, ev }')
  set -- $(printf '%s\n' "$STATS" | head -1)
  T_CHECKS=$((T_CHECKS + $1)); T_403=$((T_403 + $2)); T_ROK=$((T_ROK + $3)); T_RBAD=$((T_RBAD + $4))
  if [ "$5" -gt 0 ] || [ "$6" -gt 0 ] || [ "$4" -ge 2 ]; then
    echo "ALERT window $SINCE .. $END: 429/5xx $5, slow session checks $6, failed redeems $4"
    printf '%s\n' "$STATS" | tail -n +2 | head -15
    totals; status "STOPPED on ALERT"; exit 2
  fi
  SINCE=$END
  status "watching, last window to $END"
  if [ -n "$WATCH_ONCE" ]; then echo "once: no alert; $(totals)"; exit 0; fi
done
echo "watch ended $(date -u +%Y-%m-%dT%H:%M:%SZ): no blocked invitee seen; $(totals)"
status "ENDED at the deadline"
