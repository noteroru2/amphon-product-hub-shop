# AMPHON — owner-reported Production backup/restore rehearsal receipt (2026-11-29)

**Classification:** sanitized QA evidence / owner-provided PowerShell transcripts; **not** a live restore conducted by GitHub Actions or the agent. **Status:** database restore and local file-copy rehearsal PASS within the scope below; **application recovery and Publisher release remain NO-GO.**

This receipt deliberately contains **no database dumps, customer records, object keys, images, SHA-256 values of real customer media, passwords, connection strings, or tokens**. Raw logs and a five-SQL-file manifest stay on the owner's protected machine, outside GitHub. PRs #182, #183 and #184 remain Draft; this document grants no Production release authorization.

## Rehearsal scope and observations

The owner provided PowerShell output from `C:\AMPHON-RESTORE-LAB` restoring a managed PostgreSQL 17.6 Supabase SQL export into a **local PostgreSQL 17.12** container. The container had **zero attached Docker networks** on repeated `docker inspect` checks; the owner also reported a Windows Firewall inbound block for its published DB port. There was **no Supabase CLI project-ref link** in the lab. This is a **Windows Docker Desktop** rehearsal, **not** the dedicated physically disconnected Linux VM required by [the stricter offline-owner runbook](EVIDENCE_PUBLISHER_OFFLINE_OWNER_REHEARSAL.md). No direct verification of the host's other network interfaces, disk encryption or external access occurred.

| Gate | Owner-reported observation | Decision |
| --- | --- | --- |
| Export integrity | Source `roles.sql`, `schema.sql`, `data.sql` preserved; derived compatible copies compared line by line; container copies matched host SHA-256 | PASS for tested copies |
| Compatibility handling | One **empty** `auth.custom_oauth_providers` COPY and two **empty** `storage.buckets_vectors` / `storage.vector_indexes` COPY blocks omitted in derived V2; original export preserved | PASS for demonstrated empty blocks; track divergence |
| Local SQL restore | `psql --single-transaction -v ON_ERROR_STOP=1` returned exit code **0** | PASS |
| Identity | `auth.users` **14** restored | PASS count only |
| Private object metadata | `storage.objects` **1**, in private evidence bucket | PASS count/path match |
| Evidence data | `public.trade_evidence` **1**, `public.trade_evidence_images` **1** | PASS counts |
| FK consistency | **324** foreign-key constraints scanned for orphans; no violations | PASS for scanned constraints |
| RLS enablement | `public.profiles`, `trade_evidence`, `trade_evidence_images`, `storage.objects` all RLS enabled | PASS boolean flags |
| Existing storage authorization | Initial local `storage.objects` policy count **0** vs live Production **3**; owner recovered the original three via local `supabase_storage_admin` over loopback TCP; `CREATE POLICY` x3, exit **0**, three names/actions/roles and principal predicate keywords verified | PASS local recovery; **exact AST/policy behavior parity not proved** |
| Original private image | Owner's saved object bytes matched the previously recorded local SHA-256 and expected byte count; filename matched restored metadata; copied recovered file had same hash | PASS local file-copy; **not a Storage API rehydration test** |
| Backup manifest | `restore-verification-manifest.txt` successfully written with hashes of five SQL files | PASS SQL files; **separate JPG/Storage inventory not included** |

Production was accessed for read-only metadata checks only. No live migrations, Production SQL writes, credentials changes, GitHub workflow dispatch, use of real media in CI, Publisher activation, image publication or deployments were performed as part of this rehearsal.

## Recovery implications

1. **Database SQL Recovery:** owner-demonstrated restore and count/FK checks PASS. The original hosted backup is **not** identical to a native self-hosted Storage/Auth version; the reproducible V2 and separate Storage RLS policy supplement are required for this particular local rehearsal.
2. **Do not overstate recovery coverage:** row counts do not prove every user can sign in, every row matches Production, all sequences/privileges/versions are equivalent, or that new transactions since the dump are protected. Per-image local SHA-256 and copy test is not confirmation that **all** hosted object bytes have been backed up.
3. **Backup completeness:** add private object-file hashes and paths to a **private** storage-specific inventory; verify encrypted/off-machine copy and restore; record dump UTC timestamp and recovery-point objective (RPO) and recovery-time objective (RTO). These were not demonstrated in transcripts.
4. **Application E2E (P0 outstanding):** with **synthetic-only** users/media on an actually isolated non-Production stack, test Owner/Admin PREVIEW and EXPORT paths, staff/anon denials, consent withdrawal, signed URL denial, direct private Storage API, current and legacy clients. A physical JPG file copy is not an API test.
5. **Production migrations (still on HOLD):** proposed Publisher migration order is `20261124_evidence_publisher.sql` then `20261126160233_evidence_recovery_local_qa.sql`; the latter changes combined Storage policy behavior. A new pre-migration protected backup and exact cutover/rollback approval will be needed once an independently reviewed release is ready. Owner's general instruction to finish QA is **not** a reason to run SQL against Production.

## GitHub release gates checked read-only on 2026-11-29

- `main` now includes the read-only PR safety workflow from merged [PR #185](https://github.com/noteroru2/amphon-product-hub-shop/pull/185) (commit `702ce0b78d318e8eedbd765a9cf030d165d4610a`).
- The `AMPHON-MAIN-PROTECTION` Ruleset (ID `28318161`) is **active** on `main`. It prevents deletion/non-fast-forward and requires PRs and the `static-checks` status. However, `required_approving_review_count=0`, stale reviews are **not** dismissed, last-push approval is **not** required and review-thread resolution is **not** required. **Independent approval gate is NOT satisfied.**
- [PR #184](https://github.com/noteroru2/amphon-product-hub-shop/pull/184) head `67efb9c6662fa0dc4751340b41975595f7539b17`: **9 PR-triggered workflows completed successfully** in queried commit results, including Evidence Publisher Draft QA. Success is synthetic QA only, not authorization to merge.
- Publisher environment opt-in and PR dispatch remain assumed **DISABLED** from the last verified/reported state; their present secret values are **not** readable by these audits. Confirm independently before any release.

## Remaining hard-stop criteria

- [ ] Owner verifies the exact 3 restored Policy definitions, using `pg_get_expr` or `pg_policies`, then executes authenticated/unauthenticated behavior tests on a disposable **synthetic** fixture.
- [ ] Storage API E2E: real API runtime with **synthetic only** image, session expiry, consent revoke, no signed URLs, 403/404 and public-deny tests; the Windows real-backup lab is **not** the place to expose services.
- [ ] Complete ingress/unfinished-body abuse mitigation at the **actual** entry point (Cloudflare Worker candidate vs direct Supabase Edge ingress); response-body timeout tests alone are insufficient.
- [ ] Independent GitHub collaborator approves and `main` Ruleset requires >=1 review, dismisses stale approvals, enforces last-push and review-thread controls; evaluate strict required-check freshness.
- [ ] GitHub App installation scope, protected Environment reviewers, service key scope and hook inventories independently verified.
- [ ] Real consent, PII and retention policies independently approved; no real-media processing during synthetic QA.
- [ ] Pre-migration encrypted off-host recovery point, full object manifest, explicit RPO/RTO, migration order and separately authorized Production runbook.

**Decision:** accept the owner-run **database restore evidence** as a successful limited local recovery exercise. Do not label application disaster recovery, Production migration readiness or Publisher activation as complete. **NO MERGE / NO DEPLOY / NO LIVE SQL / NO REAL MEDIA / PUBLISHER DISABLED**.
