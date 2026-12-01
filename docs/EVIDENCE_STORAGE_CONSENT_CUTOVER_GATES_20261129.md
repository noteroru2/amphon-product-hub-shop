# Evidence source Storage RLS cutover — PROPOSED ONLY (2026-11-29)

**HARD HOLD: Not applied to Production.** This release candidate is isolated under `release-candidates/`, deliberately **outside** `supabase/migrations/` to prevent `supabase db push` applying it unexpectedly. It extracts just the reviewed consent-aware source Storage SELECT policy set from synthetic QA, not the full 23KB recovery/operations migration.

## Current Production evidence (metadata-only)
- The private `trade-evidence-private` bucket has 1 image.
- Three legacy Storage policies remain; `evidence_storage_admin_read` is **PERMISSIVE**, allowing authenticated owner/admin reads by evidence folder even if consent was later revoked.
- The `public.evidence_private_access(uuid,text)` RPC is now installed via migration `20261129063413`, with current `auth.sessions` owner/admin check; anon cannot call it.
- Hub now contains **explicit OFF** `VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED` UI cutover. Dark Private Media Worker is uploaded, configured with Supabase publishable key, and has `EVIDENCE_PRIVATE_MEDIA_ENABLED=false`, no public routes/domains.
- **Do not enable** either in Production yet.

## Mandatory gate before applying candidate
1. Owner/Codex creates a **new encrypted, independently restored** SQL + image backup from the CURRENT Production database *after* the Phase-1/RPC schema migration, and records a safe timestamp/hash summary.
2. Owner tests existing authenticated employee Hub uploads, previews, download and deletion in an isolated environment, plus old session behavior.
3. Deploy a dedicated private-media Worker ingress route with **runtime OFF**; verify anonymous, wrong origin, GET, bad payload, oversized/chunked and expired user auth fail. Avoid sharing JWT, signed URLs, original images or Storage keys in CI.
4. Test valid Owner preview/export and revoked-consent paths end-to-end through the new RPC + private Worker **before** disabling the old signed URL route.
5. Coordinate Hub Vite build with `VITE_EVIDENCE_PRIVATE_MEDIA_ENABLED=YES_OWNER_ENABLED` and exact endpoint; verify rollback and room for long-lived tabs/cache. No fallback to signed URLs when active.
6. Apply the restrictive Storage policy only after coordinated old-client cutover and review; test that new signed URLs are denied, private authenticated reads are gated by active session and consent, and original INSERT/DELETE policies continue to work.
7. **Old signed URLs remain valid until expiry regardless of RLS.** Existing Hub issued 15-minute URLs. Wait beyond 15 minutes since last issue, inspect browser/CDN caches, or plan a separately approved global signing-key revoke. **Do not claim immediate revocation.** See Supabase Storage official guidance.
8. Scope versioned rollback for only these added policies/functions. Never overwrite new customer transactions with an old database dump.

### Live acceptance matrix (minimum)
- owner active session / consent yes / private GET: 200 and correct image hash, cache-control no-store
- admin active session / PREVIEW allowed / EXPORT denied: expected statuses
- anon, staff, suspended owner, revoked session, missing session_id: denied
- consent changed after first access: second access denied; no public or signed URL
- wrong image ID/path, wrong method/origin, oversized MIME/bytes, slow body: denied
- upload new evidence, update approval, delete image with existing Hub owner/admin roles: unchanged
- signature of private image never appears in React HTML, GitHub PR, generated source, log or R2 public route
- Publisher queue remains zero until explicit owner final consent and job mapping review

**Only when all gates pass:** copy exact audited SQL into a new timestamped `supabase/migrations/` file, re-run migration preflight and owner-only deploy. Never execute this candidate with `db push` or paste it into SQL Editor beforehand.
