# AMPHON Evidence Publisher — owner-only, feature-OFF production migration gate

**2026-11-29 status:** **PHASE-1 PRODUCTION SCHEMA APPLIED; QA POSTFLIGHT PASS; PUBLISHER DISABLED.** This is an additive schema-only release candidate extracted from broad Draft PR #182, and contains no Publisher Worker or Hub application code.

## Scope: phase 1 only

`supabase/migrations/20261129054333_evidence_publisher_private_schema.sql` defines exactly two new private tables:
- `public.commerce_evidence_publication_requests`: private queue, RLS enabled, no browser permissions, service_role server-only CRUD.
- `public.commerce_evidence_page_source_mappings`: private review mapping, RLS enabled, no browser permissions, service_role SELECT, `enabled DEFAULT false`.

The release copy uses a standard 14-digit migration version; its SQL content matches the reviewed QA source `20261124_evidence_publisher.sql` without functional changes. The migration does **not** create, enable or dispatch a publication request, change legacy `storage.objects` policies, deploy Cloudflare Workers, or configure real media. Its FK erasure behavior is `ON DELETE CASCADE` for evidence/image, which must be reviewed before a live apply. **Do not apply the second recovery migration** `20261126160233_evidence_recovery_local_qa.sql` in this release; it modifies shared Storage authorization and requires coordinated clients and old-session tests.

## Verified on the actual hosted Production database (metadata SELECT only)

The preflight was performed against PostgreSQL **17.6** on 2026-11-29, and all of the following predicates returned `true`:
- All five referenced public source tables exist and have RLS enabled.
- Exactly six referenced UUID/text FK key metadata types match expectations.
- Both proposed publisher tables are absent.
- `service_role` and `gen_random_uuid()` exist.
- Existing evidence bucket `trade-evidence-private` is `public=false`.

These checks confirm **schema readiness**, not a production migration execution or fresh restorable backup.

## Mandatory owner-hosted latest backup checkpoint (satisfied for Phase 1 by owner-reported restore and verified encrypted archive)

The owner previously demonstrated a successful compatible restore of an earlier **real** SQL backup in a network-isolated Windows Docker lab (14 Auth users, 1 Storage metadata row, 1 evidence/1 image, 324 FK checks, local restoration of 3 existing Storage policies and 1 image SHA-256 copy test). This does **not** prove a new pre-release recovery point or a complete Storage/API restore. No source image bytes, dumps, passwords or hashes belong in GitHub.

Before any LIVE DDL:
1. On the **owner's protected Windows workstation**, export a **new timestamped** roles/schema/data backup from the correct hosted project using the verified Supabase CLI `db dump` commands (or the official scoped `pg_dump` equivalent); do not store exports in the repo, GitHub Actions, CI artifacts or chat. Store a manifest (UTC timestamp, database/version, file sizes/SHA-256, encrypted/off-machine copy), separate **full Storage object-byte inventory** and source-policy export. Verify the initial snapshot includes Auth and Storage managed-schema data if those are required for disaster recovery.
2. Perform a *new*, no-network, off-production restore rehearsal, verify permissions and row counts, inspect discrepancies to hosted production and compute recorded approved RPO/RTO. Do not assume the earlier SQL file copy test proves a hosted Storage API can serve a restored image.
3. Owner confirms a non-sensitive backup receipt (timestamp, PASS/FAIL, manifest exists, all relevant files covered) and authorization for the *exact phase-1 migration* separately; never share keys, raw dumps or customer photographs. No paid Supabase branch is required.
4. Confirm no concurrent schema release, unexpected migration drift, or live evidence data change. If the snapshot predates a concurrent business transaction, preserve newer live records.

## Read-only preflight (execute before any DDL)

```sql
WITH existing AS (
 SELECT c.relname AS name,c.relrowsecurity AS rls_enabled
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname IN
 ('trade_evidence','trade_evidence_images','commerce_seo_sites',
  'commerce_seo_portfolio_projects','profiles')
), types AS (
 SELECT table_name,column_name,udt_name FROM information_schema.columns
 WHERE (table_schema='public' AND
   (table_name='trade_evidence' AND column_name='id' OR
    table_name='trade_evidence_images' AND column_name IN ('id','evidence_id') OR
    table_name='commerce_seo_sites' AND column_name='id' OR
    table_name='profiles' AND column_name='id'))
   OR (table_schema='auth' AND table_name='users' AND column_name='id')
)
SELECT current_setting('server_version') AS pg_version,
 (SELECT count(*)=5 AND bool_and(rls_enabled) FROM existing) AS source_rls_pass,
 (SELECT count(*)=6 AND bool_and(CASE WHEN table_name='commerce_seo_sites'
 THEN udt_name='text' ELSE udt_name='uuid' END) FROM types) AS fk_types_pass,
 to_regclass('public.commerce_evidence_publication_requests') IS NULL AS queue_absent,
 to_regclass('public.commerce_evidence_page_source_mappings') IS NULL AS mapping_absent,
 EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') AS service_role_exists,
 EXISTS(SELECT 1 FROM pg_proc WHERE proname='gen_random_uuid') AS uuid_function_exists,
 EXISTS(SELECT 1 FROM storage.buckets WHERE name='trade-evidence-private' AND public=false) AS private_bucket_pass;
```

If any predicate fails or the post-backup production fingerprint changes unexpectedly: **STOP**.

## Controlled phase-1 release protocol (executed 2026-11-29, receipt below)

- Verify the exact reviewed SQL SHA/ref and protected GitHub PR status. Do not deploy the broad 109-commit PR #182, and do not use `supabase db push` (could apply unrelated pending migrations).
- Only after the owner-hosted backup checkpoint and an explicit exact-target release approval, execute this **one** named migration via a transactional, stop-on-error migration tool. Preserve a migration/version receipt; never use `DROP TABLE CASCADE` to undo a committed release.
- Postflight: both tables exist with RLS enabled, queue count 0, enabled page mappings 0, browser grants absent, server-only required grants present; `storage.objects` original three policies unchanged, private bucket remains private; Hub and Workers Publisher/Private Media still OFF/undeployed.
- If postflight fails: stop, preserve logs, keep feature disabled, use an approved additive forward-fix/rollback procedure. Do not restore an old snapshot over newer customer transactions.

## Cloudflare dark-deploy receipt (2026-11-29; Private Media ONLY)

Read-only worker inventory confirmed no existing `amphon-evidence-private-media`. The reviewer then uploaded the audited QA source as a two-module Worker (entry source Git blob `6cb803af4735b9abb12b495f79700af6eee8aedc`, shared handler blob `9931e1a4393a881cd1642d8acfd3b0614c779ca2`), with only the relative import path rewritten to local `./shared.mjs` for direct multipart upload. No security logic or behavior was edited.

Cloudflare API upload returned `success=true`; subsequent reads confirmed:

- Worker `amphon-evidence-private-media` **exists**, deployed script metadata visible.
- `workers.dev` **disabled**, Preview URLs **disabled**, **zero** Worker custom domain bindings.
- Only bound variable is `EVIDENCE_MEDIA_ORIGIN` (plain text). **No SUPABASE_URL, no publishable key, no service-role key, no R2 binding, no customer data**.
- The handler's configuration fails closed (503 if invoked without keys) and the service is **not publicly routable**. This is a **dark, inert deployment**, not a completed HTTP ingress, consent, real Storage API or customer-media test.
- The actual Publisher queue Worker `amphon-evidence-publisher` has **NOT** been deployed, configured, routed, or activated. All Publisher/PR dispatch flags stay disabled.

**Do not enable workers.dev, preview, routes, keys or Hub client URL without fresh backup, migration, direct ingress tests and separate release checks.** Do not treat this as a Production E2E PASS.

## Phase 2/3 intentionally isolated

A later dark deployment may bundle Cloudflare `amphon-evidence-private-media` / `amphon-evidence-publisher` with `workers_dev:false`, no public route and all dispatch flags false. It requires runtime/ingress testing and **cannot be inferred from synthetic CI**. Do not add service-role secrets or real data to public Workers/Hub.

**Owner-only review means no independent human approval is required; it does not waive checks, backups, consent, RLS, final rollback approval or live API ingress testing.**


## Actual Production Phase-1 release receipt (2026-11-29)

- Narrow PR [#187](https://github.com/noteroru2/amphon-product-hub-shop/pull/187) merged into `main` as `af47d212f05a460645e36da3b440761a5528f438`; exactly 2 files, no Hub/Shop/Worker application changes.
- Backup: owner/Codex reported full current encrypted Archive validation (49 files, SHA-256, real private image restored locally). Google Drive metadata independently confirmed `AMPHON-DR-20261129T044753Z.7z`, **16,132,961 bytes**, in an unshared owner-only folder. The archive contents, encryption mode and local SHA-256 were not inspected by ChatGPT.
- Supabase project `mfpdtlxwdbxitgfzdape` was `ACTIVE_HEALTHY`. Immediately before DDL the SQL preflight verified new tables absent, three unchanged Storage policies and one private Storage image. Exact SQL blob `69949fd0c153d91dfaf80328db8ca616849ccc49` was applied via Supabase management migration tool with result `success:true`.
- **Actual remote migration history version** is `20261129054333`, migration name `evidence_publisher_private_schema`. The original GitHub migration filename used `20261129043000` and is changed in this source follow-up to the **recorded remote version**. Byte-identical SQL; **DO NOT RE-EXECUTE** the schema migration.
- Read-only postflight at **2026-11-29 05:43:45 UTC**: 2 new tables; 2/2 RLS enabled; no anon/authenticated grants; service-role SELECT allowed; queues 0; mappings 0; enabled mappings 0; new public-table RLS policies 0 (default deny), existing `storage.objects` policies 3; source private images 1; source bucket `public=false`.
- No DDL for the separate Storage-policy recovery migration; no evidence publication, no real photo transfer, no Publisher Worker activation. Dark Private Media Worker remains intentionally unroutable.
- Phase 1 is complete only. **Phase 2 (live ingress testing, mapped destinations, protected draft PR executor, consent/PII checks) is NOT authorized or released by this receipt.** Continue owner-only review with PR/CI, do not disable branch protections.
