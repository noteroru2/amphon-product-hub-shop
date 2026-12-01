# Durable journal release candidate — NO PROD DDL
Linked to #191 and #195; independent of #196. Source QA commit b793d80ca58aa6f4d4427241264c95ed3e5e71c9.

This file lives outside supabase/migrations. Do not apply it to the hosted database or promote this PR while the release gates remain open. Existing live_session and source_access functions and their ACLs are deliberately preserved. New table/function revocations are scoped to the new objects. Cleanup is initialized disabled; never enable it in this release.

## Required validation in disposable restored lab
- Verify fresh encrypted post-RPC DB and Storage byte backup, restore/hash receipt. Confirm exact production schema and current RPC ACL before testing.
- Apply candidate in an isolated transaction/lab only; verify 5 new RLS tables, service-only journal RPC, owner-only approval/revocation, no direct table access for anon/auth/service, existing source RPC ACL and behavior unchanged.
- Test queue guard with existing insert/update/cancel/delete flow; concurrent queue/operation locks, idempotency conflict, token fencing, no automatic takeover, owner session revocation and one-time quiescent recovery.
- Test STAGE/PR recovery across every checkpoint with fake R2 and fake GitHub, no live customer bytes, no credentials; verify consent withdrawal before/after remote write, stale mapping/target/SHA and blocked receipts, rollback. Review SQL NULL handling and checkpoint validation, including malformed inputs, before approval.
- Confirm no unintended effects on Hub uploads/deletes or private-media RPC. Storage consent cutover remains separate (#196). Never enable cleanup or permit automatic merge/deploy.
- Run existing durable recovery tests and actual PostgreSQL integration tests; static isolation tests do NOT establish SQL correctness or live acceptance.
- Only after current backup, isolated integration PASS and owner-approved live-session gates: generate narrow migration, revalidate exact diff, apply in controlled release with flags OFF, record actual migration version and ACL/rollback receipt.

Current decision: NO-GO for Production activation. This candidate is not a migration or live E2E receipt.

## P5A real-schema finding (2026-12-01)
The restored-lab stage call failed with permission denied for schema evidence_internal. Production read-only ACL check confirms service_role lacks schema USAGE while authenticated has USAGE. The old synthetic fixture incorrectly granted it. Use a fixed-search-path SECURITY DEFINER public evidence_operation wrapper with service-only EXECUTE, no direct helper EXECUTE and no schema grant. Existing private RPC/helper ACLs remain unchanged. Re-run synthetic CI and the full restored-lab transaction at the new exact blob; this change alone is not production approval.
