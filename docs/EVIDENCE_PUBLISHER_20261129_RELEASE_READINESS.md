# AMPHON Evidence Publisher — 2026-11-29 release readiness and security gate register

**Status: PRODUCTION NO-GO. Review-only follow-up to Draft PR #182.**

**Owner real-backup update (2026-11-29):** The owner provided successful Local SQL restore, 324-FK audit, private-object file-copy hash check and local recovery of the three existing Storage policies. See [sanitized owner recovery receipt](EVIDENCE_OWNER_BACKUP_RESTORE_RECEIPT_20261129.md) for exact tested and untested scope. The strict disconnected-VM rehearsal and application-level Storage API authorization tests remain outstanding. Do **not** interpret owner-reported logs as an independent live inspection of the original backup or Production release approval.
This document does **not** approve any merge, deployment, production migration, credential creation, real-customer photo access, publication, GitHub workflow dispatch, retention deletion, or feature-flag activation.

- Central repository: `noteroru2/amphon-product-hub-shop`
- Evidence QA PR: [#182](https://github.com/noteroru2/amphon-product-hub-shop/pull/182) (Draft, open, **do not merge**); fixed reviewed head `b793d80ca58aa6f4d4427241264c95ed3e5e71c9`; base `main` `79778626a58fd9077ca81f4655c0a19fe9896328`.
- Separate ONE-4B security-only PR: [#183](https://github.com/noteroru2/amphon-product-hub-shop/pull/183) (Draft, do not merge); exact one-file commit `8205a01a782ac748900824ec6885860c16604447`.
- This follow-up branch starts from the **unchanged** approved #182 SHA. Its QA/review fixes are **not** incorporated into PR #182 until a future separately approved release plan.
- Hosted PR #182 CI: 10/10 workflow runs finished success, including Hub + Shop UX and Evidence Publisher Draft QA. The ONE-3C `deploy-production` job was skipped, not executed. This is CI evidence, **not** a release gate override.

## Review of complete #182 change surface

GitHub compare and all 76 PR file patches were enumerated on 2026-11-29. The PR has **109 commits ahead of main**, **8,047 additions and 672 deletions**, grouped as:

| Group | Files | Release focus |
| --- | ---: | --- |
| CI / credentials | 3 | protected dispatch workflow, QA isolation and legacy ONE-4B writer |
| Documentation | 8 | stale #181 references, contradictions between historical and current gates |
| Automation / recovery scripts | 20 | GitHub App tokens, private image Sharp/R2 handling, operation journal and cleanup |
| Hub UI / libraries | 10 | owner-only evidence controls, cache, private media client |
| Private media Auth / Edge function | 2 | auth, origin checks, request-body ingress and Storage reads |
| Production-proposed SQL migrations | 2 | queue and review mapping, recovery/private-media policies |
| Synthetic tests / fixtures | 22 | CI, migration, consent, private-media, cancellation/recovery |
| Worker files | 2 | metadata queue Worker and disabled deployment config |
| Dependencies | 1 | npm lockfile |
| Other configuration / static assets | 6 | Vite, TypeScript, package scripts, cleanup and ignore rules |

**Disposition:** Full *inventory and risk-oriented patch screening* is complete; a full independent human review of all application and SQL semantics **is not complete**. No 109-commit broad merge is authorized. Focused required review order: (1) elevated service-role and RLS paths, (2) direct and indirect GitHub credential/commit writes, (3) Storage restrictive policies and live clients, (4) durable R2 cleanup and deletion receipts, (5) UX and dependencies. Resolve findings before any narrow release PR.

## P0 A — Unfinished HTTP request ingress

Observed during disposable Local Supabase Edge ingress tests: **12 PASS / 1 FAIL**; an unfinished chunked request produces a handler-side 422 after about 5 seconds, but the stock Local Edge dispatcher still drains/awaits the unfinished body after handler return. The client received no response within an 8-second test deadline. This is **upstream of / outside the application handler's ability to terminate the connection**.

Follow-up branch improvement: the **Cloudflare metadata queue Worker** now rejects an unfinished 12 KB request body after 5 seconds, cancels the reader without awaiting a hostile stream, checks request abort, and returns 408. A new synthetic stalled-stream test checks timeout and verifies no queue write. These are separate from Supabase Edge ingress and do **not** close the Local Edge gateway failure.

**Production pass criteria:** a tested ingress control on the actual entry point (Gateway/runtime/edge that receives client bytes) must bound request size, total stream duration, idle duration and concurrent connections, and must prevent unbounded post-handler draining. Check that clients cannot bypass any proxy by calling the direct Supabase Functions origin; preserve existing JWT/consent/RLS. Repeat incomplete-body probes at both gateway and actual production-equivalent edge without touching customer data. If upstream config is not enforceable in the current hosting plan, **do not enable the private-media endpoint**.

## P0 B — Main protection and separate ONE-4B writer

The earlier read-only audit reported an unprotected main. **Updated read-only GitHub check 2026-11-29:** the `AMPHON-MAIN-PROTECTION` Ruleset (ID `28318161`) is now **active** on `main` with PR enforcement, non-fast-forward/deletion protections and a required `static-checks` status. [PR #185](https://github.com/noteroru2/amphon-product-hub-shop/pull/185) merged the read-only, always-on PR CI workflow to main (`702ce0b78d318e8eedbd765a9cf030d165d4610a`). **The Ruleset still has zero required reviewers**; stale-review dismissal, last-push approval and thread resolution are all disabled. A present Ruleset is **not** an independent human approval gate. The legacy main ONE-4B workflow can still write directly to main on matching pushes and lacks the proposed exact owner opt-in. PR #183 stages the reviewed **one-file** correction only, from main. It remains Draft.

**Required independently approved configuration:**
1. Nominate a real, independent GitHub collaborator with appropriate write/review permissions. Do not invent a reviewer, silently grant admin, or add bypass actors.
2. Configure active `main` ruleset requiring PR and at least one independent approval, dismissing stale reviews, requiring latest-push approval and thread resolution; disallow deletion and force pushes. See [owner approval package](EVIDENCE_PUBLISHER_OWNER_APPROVAL_PACKAGE.md).
3. Establish an actual unique always-running, non-deploying PR CI required check; do not invent or require path-skipped check names.
4. Keep `ONE4B_PATCH_MAIN_WRITE_APPROVED` unset/disabled. Separately approve and independently review a narrow #183 merge before it can change main. Never merge #182 wholesale as a shortcut.

No GitHub protection settings were changed by this QA document update. The Ruleset is now active but **independent approval has not been verified**; this P0 blocker remains open.

## P0 C — Production migration order and recovery

Read-only live Supabase evidence (2026-11-29): project `mfpdtlxwdbxitgfzdape`, PostgreSQL 17.6, healthy. Referenced public tables (`trade_evidence`, `trade_evidence_images`, `profiles`, `commerce_seo_sites`, `commerce_seo_portfolio_projects`) are present and RLS-enabled. Proposed publisher queue and page-source mapping tables and `evidence_internal.media` **do not exist**. The proposed migrations are **not applied** in the live migration history.

**Exact order and dependency:** `supabase/migrations/20261124_evidence_publisher.sql` first (two private tables and queue FK); then `supabase/migrations/20261126160233_evidence_recovery_local_qa.sql` (references queue table, internal schema, guarded functions and restrictive Storage policies). Existing live UUID/text key columns match the principal referenced types; this is not a full hosted policy or privilege audit. Migration 2 changes existing private-bucket authorization and needs coordinated client/backend release; cannot be treated as an independent safe schema addition.

**No live SQL authorization.** The owner has now demonstrated via local PowerShell outputs a compatible V2 restore of the real SQL dump (14 Auth users, one Storage object metadata row, one trade evidence row and one image row), 324 FK checks, separate recovery of the three existing `storage.objects` policies, and one saved photo's local hash-preserving file-copy test. This partially closes the former blanket **no tested real backup** assertion; see [owner recovery receipt](EVIDENCE_OWNER_BACKUP_RESTORE_RECEIPT_20261129.md). Important limits: Windows Docker isolation does **not** satisfy the dedicated disconnected-Linux-VM criterion in the current offline runbook; the test did not prove full Storage API rehydration, hosted Auth sign-in, verified off-host encryption, complete object inventory, snapshot RPO/RTO or full service disaster recovery. Before any migration, establish a new protected recovery point and an approved forward-fix plan; never `DROP TABLE CASCADE` or restore over newer business transactions. Follow [Free-plan backup/runbook](EVIDENCE_PUBLISHER_FREE_PLAN_BACKUP_AND_MIGRATION_RUNBOOK.md). Do not create a paid branch without a separate cost decision.

## P1 D — App, Environment and credential isolation

A linked GitHub connector exposes one accessible installation, but does **not** prove a complete account-wide installed GitHub Apps/permission/event inventory. Vercel hook inventory was incomplete (prior GET denied). Account/provider scope must be verified before granting any automated write. Both `evidence-draft-pr-protected` and `seo-production-evidence-protected` were last reported with only owner reviewer and `prevent_self_review=false`; **independent approval not proven**. Do not auto-approve or release waiting jobs when editing policy.

Review GitHub App installation on **one specifically approved repository**, short-lived token scopes, non-public secret values, and Action job-level `contents:write` exposure. The proposed `sb_secret_*` Supabase server credential has broad elevated authority despite its name; require separate owner authorization and strict server-only handling. Keep `EVIDENCE_DRAFT_PR_ENVIRONMENT_APPROVED` disabled and `EVIDENCE_PR_DISPATCH_ENABLED` false.

## P1 E — Real images, consent, privacy, retention

Only **metadata and schema** were inspected; no real customer photo, ID, serial number, payment receipt or R2 object was opened. Existing `permission_confirmed`, `privacy_reviewed`, `approved_for_public` flags plus RLS are useful prerequisites, **not** evidence that each image has valid scope-specific consent or that visible PII was redacted.

Require per-image owner review of usage rights, faces, serial numbers, IDs, receipts, EXIF, recognizable PII, transaction claim (`VERIFIED_TRANSACTION` only when actually verified), correct brand/site and page path, withdrawal flow and retention response. Sharp removes metadata; it does not automatically conceal visible information. Public media publication and real-photo website PR remain disabled.

R2 cleanup is deliberately deferred/locked: deletion must preserve sharing/reference safety, exact ETag/owner approval, retention and audit. Revoked or previously downloaded photos cannot be recalled from external copies.

## P1 F — Update current PR identifiers without altering history

Primary runbooks should show #182 as the **current** QA PR and #183 as the **separate** ONE-4B patch. Older #181 entries are historical and can remain only when clearly labeled as historical. This file is the current cross-document gate record. Do not rewrite previous test timestamps/commit SHAs or claim that an old test ran on the new follow-up branch.

## Follow-up security work on QA-only Draft PR #184

Subsequent QA-only changes (not yet merged into #182) add:
- A bounded 15-second Supabase private Storage **response-body** read in the Node/Sharp runner, with non-blocking reader cancellation for stalled streams and an abort signal path. Synthetic regression tests cover an incomplete stream, valid/oversize bytes and upstream abort. This closes only the **Node client-side stream** risk, not Supabase Edge ingress or GitHub Actions privilege boundaries.
- A strict protected Draft PR executor job guard requiring canonical repository **and** `github.ref == 'refs/heads/main'` **and** `github.event_name == 'workflow_dispatch'`. This is defense-in-depth if Environment branch policies drift; it does not substitute for independent reviewer protection, app scope or disabled opt-in.
- Existing `EVIDENCE_DRAFT_PR_ENVIRONMENT_APPROVED` and `EVIDENCE_PR_DISPATCH_ENABLED` must remain disabled in Production. No actual secret values were read.

### Hosted SQL compatibility inspection (read only, 2026-11-29)

Checked directly against live PostgreSQL 17.6 metadata, without migrations or customer records:
- UUID evidence and image IDs, text SEO site ID and storage_path, and boolean consent flags are present with expected basic data types.
- `auth.uid()` returns uuid, `auth.jwt()` returns jsonb, `auth.sessions.not_after` exists.
- `storage.allow_only_operation(text)` and `storage.allow_any_operation(text[])` exist and return boolean.
- The existing Storage objects policies are `evidence_storage_admin_read`, `evidence_storage_admin_insert` and `evidence_storage_admin_delete` for authenticated users. The **new restrictive policies** proposed in the recovery migration have **not** been applied. A live Auth/Storage impact and policy-composition review is still required.
- Proposed publication queue/mapping and internal recovery schema remain absent. This metadata check does not demonstrate hosted migration success or real user/media compatibility.

### External platform limitation (do not relabel as PASS)

Supabase currently documents a 150-second hosted Edge Function request idle timeout; its stock Local Edge dispatcher has the separate unfinished-request post-handler drain failure identified above. Client-side 5-second read timers and the Cloudflare metadata Worker guard **cannot** terminate a connection before Supabase's direct gateway receives the request. Do not deploy/enable `evidence-private-media` until a provider/ingress mitigation is tested at the actual public entry point and a direct-Supabase-origin bypass is ruled out.

## 2026-11-29 alternative ingress — Cloudflare private-media Worker (QA CANDIDATE ONLY)

**Purpose:** Avoid the observed Supabase Local Edge dispatcher post-handler drain for incomplete client HTTP bodies. The browser can send its bounded POST to a separate Cloudflare Worker at `/api/private-image`. The Worker calls Supabase **Auth GET**, a consent+RLS-checking `evidence_private_access` RPC (twice), and **authenticated Storage GET**; it does NOT POST browser bytes to any Supabase Edge Function. This is a new pathway, **not** evidence the old Supabase gateway was repaired.

**New source:** `workers/evidence-private-media/index.mjs`, `workers/evidence-private-media/wrangler.jsonc`, `tests/evidence-private-media-worker.test.mjs`. This uses the same `createPrivateMediaHandler` implementation and has no service-role key, no R2 object-write binding, no signed URL generator, no publisher queue/PR credential. Private evidence remains behind live Owner/Admin checks, RLS, current consent, no-store, content-type and 8 MiB response limits. Input JSON byte limit 1 KiB; input deadline 5s; upstream deadline 15s.

**Switch is OFF by default:** the existing Hub URL remains unchanged unless an explicitly configured `VITE_EVIDENCE_PRIVATE_MEDIA_API` points to the new **exact** `https://<approved-host>/api/private-image` endpoint. An invalid configured endpoint fails closed without falling back. `workers_dev:false` and no route are declared; generating the Worker bundle does not deploy it.

**Required isolated release order (NOT AUTHORIZED YET):**
1. Confirm read-only live Supabase RLS/Storage behavior, database/Storage backup and scoped consent of each image; prepare migration pair `20261124_evidence_publisher.sql` then `20261126160233_evidence_recovery_local_qa.sql` in a separately approved and coordinated release.
2. Prove the Cloudflare Worker can use a publishable key and validated Supabase project URL, without service-role secrets. Allow only `https://hub.amphon.co.th` Origin. Keep no preview/public routes until a private, synthetic-only isolated test is approved.
3. Measure actual Cloudflare ingress (unfinished chunked request, idle timeout, byte bounds, concurrent connections) and confirm that the browser uses the Worker URL and **cannot bypass it** via a deployed direct Supabase Edge image handler. Since direct Supabase Storage and RPC still exist, verify that their own policies authorize access independently. HTTP direct Edge Function can remain undeployed.
4. Independently review and apply a main Ruleset before any PR merge. GitHub's current repository metadata is **visibility public** (2026-11-29), so public-repository Free-plan protection is documented as available. The older private-repository plan warning was an assumption and must not be treated as verified.
5. Coordinate environment configuration and Hub client deployment with an approved canary; verify authorized photo bytes, wrong Origin, revoked consent, invalid token, old clients, CORS, cache headers, rollback and no public media. Obtain separate owner approvals for deployment, migrations and real customer image review.

**Blocking status:** gateway equivalence is not assumed, synthetic tests only until provider-level QA. No worker deployed, no `VITE_EVIDENCE_PRIVATE_MEDIA_API` configured, no secrets created and no customer media accessed. This candidate cannot mark Production GO without those external checks and an independent reviewer.

## Checklist before any production request

- [x] Main/#182 SHA and Draft status read; ten GitHub workflow runs success.
- [x] Full 76-file patch inventory and risk classification recorded.
- [x] Live schema/RLS and migration absence checked read-only.
- [x] Standalone one-file ONE-4B Draft PR #183 staged.
- [ ] Follow-up Worker input test completes on GitHub synthetic CI at its new SHA.
- [ ] Actual Supabase ingress incomplete-body test and concurrency/stream deadlines pass.
- [ ] Active main Ruleset and `static-checks` exist, but **independent reviewer requirement still missing** (Ruleset review count = 0, stale/last-push/thread checks disabled).
- [ ] #183 narrow patch independently approved; #182 full diff split into reviewed release units.
- [ ] Complete App, Vercel hook, Environment and Secrets scope audit.
- [ ] Owner's limited real SQL restore and one-file Storage hash recovery **reported PASS** (see receipt), but off-host encrypted snapshot, all object inventory, strict VM isolation, RPO/RTO, Storage API restoration and migration receipts are still not approved.
- [ ] Individual real media consent/PII/retention gates approved.
- [ ] Separate explicit authorization for each real Migration, credential, Deploy, Publisher activation or website publication.

**Final decision: QA and review work may continue; Production NO-GO.**
