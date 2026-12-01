#!/usr/bin/env bash
set -euo pipefail
# Synthetic CI only. Explicitly connect to the loopback disposable service.
test "${PGDATABASE:-}" = evidence_synthetic
test "${PGHOST:-}" = 127.0.0.1
test "${PGUSER:-}" = postgres
test "${PGPASSWORD:-}" = synthetic_only
export PGCONNECT_TIMEOUT=5
PSQL=(psql -X -v ON_ERROR_STOP=1 -Atq)
tmp=$(mktemp -d)
holder= competitor=
cleanup() { if [ -n "$holder" ]; then kill "$holder" 2>/dev/null || true; fi; if [ -n "$competitor" ]; then kill "$competitor" 2>/dev/null || true; fi; rm -rf "$tmp"; }
trap cleanup EXIT
key='evidence/00000000-0000-4000-8000-000000000013/00000000-0000-4000-8000-000000000014.webp'
req='00000000-0000-4000-8000-000000000015'
token1='00000000-0000-4000-8000-000000000016'
token2='00000000-0000-4000-8000-000000000017'
begin_sql() { printf "SELECT public.evidence_operation('begin',jsonb_build_object('kind','STAGE','op_key','STAGE:%s','key','%s','request_id','%s','fingerprint',repeat('f',64),'digest',repeat('a',64),'token','%s'));" "$key" "$key" "$req" "$1"; }
PGAPPNAME=evidence_ci_holder "${PSQL[@]}" -c "BEGIN; SET LOCAL ROLE service_role; $(begin_sql "$token1") SELECT pg_sleep(8); COMMIT;" >"$tmp/holder.log" 2>&1 &
holder=$!
ready=0
for _ in $(seq 1 40); do
  if [ "$("${PSQL[@]}" -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='evidence_ci_holder' AND wait_event='PgSleep'")" = 1 ]; then ready=1; break; fi
  sleep 0.1
done
test "$ready" = 1
PGAPPNAME=evidence_ci_competitor "${PSQL[@]}" -c "SET statement_timeout='15s'; SET ROLE service_role; $(begin_sql "$token2")" >"$tmp/competitor.log" 2>&1 &
competitor=$!
blocked=0
for _ in $(seq 1 30); do
  if [ "$("${PSQL[@]}" -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='evidence_ci_competitor' AND wait_event_type='Lock'")" = 1 ]; then blocked=1; break; fi
  sleep 0.1
done
test "$blocked" = 1
wait "$holder"; holder=
if wait "$competitor"; then echo 'competing token unexpectedly succeeded'; exit 1; fi
competitor=
grep -q 'EVIDENCE_OPERATION_BUSY_QUIESCENT_OWNER_RECOVERY_REQUIRED' "$tmp/competitor.log"
test "$("${PSQL[@]}" -c "SELECT count(*) FROM evidence_internal.operations WHERE request_id='$req' AND state='RUNNING' AND token='$token1'")" = 1
test "$("${PSQL[@]}" -c "SELECT count(*) FROM evidence_internal.operations WHERE request_id='$req'")" = 1
test "$("${PSQL[@]}" -c "SELECT count(*) FROM evidence_internal.media m JOIN evidence_internal.operations o ON m.busy=o.id WHERE o.request_id='$req'")" = 1
echo SYNTHETIC_CONCURRENT_RESERVATION_PASS
