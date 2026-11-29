# AMPHON Private Media RPC release receipt — 2026-11-29

**Status: RPC-only Production migration APPLIED and tested; Storage policy cutover and live HTTP private-image tests NOT YET COMPLETE.**

- Migration version recorded by Supabase: `20261129063413`, name `evidence_private_access_rpc_only`.
- Original QA-sourced narrow release: [PR #192](https://github.com/noteroru2/amphon-product-hub-shop/pull/192), three files, 3/3 CI checks success before merge.
- SQL blob `427eb6e7ec9a4212c5b6b8e48fd3f24b307ef6c1` unchanged by the filename alignment PR; database migration **must not be applied again**.
- Postflight via read-only SELECT confirmed:
  - `public.evidence_private_access(uuid,text)`: 1 function.
  - `anon` execute: false; `authenticated`: true; `service_role`: false.
  - Public wrapper is SECURITY INVOKER, internal function SECURITY DEFINER with empty `search_path` and current Auth session/owner checks.
  - Existing `storage.objects` policies remain exactly 3.
  - Publisher queue 0; enabled page mappings 0; original evidence bucket remains private.
- A real signed-in owner HTTP Preview/Export, expired-session, revoked consent and storage cross-user test **has not** been completed. The PR's synthetic tests and SQL grants alone do **not** attest that operational acceptance.
- The old Hub image preview uses 15-minute signed URLs and the old permissive Storage read policy. These remain until a coordinated UI/Storage release. Never publish signed customer media URLs.
- The encrypted Google Drive backup and local restore were owner/Codex reported PASS before this RPC deployment; preserve a new up-to-date protected recovery point before any intrusive Storage policy migration.

**Do not enable Worker routes/flags, private-image UX cutover, protected Draft PR dispatch or customer-media publication until remaining gates pass.**
