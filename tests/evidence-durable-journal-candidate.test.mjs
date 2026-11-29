import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
const sql = readFileSync(new URL('../release-candidates/evidence_durable_journal.sql', import.meta.url), 'utf8')
test('journal candidate is isolated from existing source RPC and storage policies', () => {
  assert.doesNotMatch(sql, /create\s+policy|storage\.objects|create\s+(?:or replace\s+)?function\s+evidence_internal\.(?:live_session|source_access)\s*\(|(?:grant|revoke)\b[^;]*\bevidence_internal\.(?:live_session|source_access)\b|revoke all on all (?:tables|functions)/i)
  assert.equal((sql.match(/create table evidence_internal\./g) || []).length, 5)
  assert.equal((sql.match(/enable row level security/g) || []).length, 5)
  assert.match(sql, /cleanup_enabled boolean not null default false/)
  assert.match(sql, /grant execute on function public\.evidence_operation\(text,jsonb\) to service_role/)
  assert.match(sql, /revoke all on function public\.evidence_operation\(text,jsonb\) from public,anon,authenticated/)
})
test('journal retains recovery and idempotency controls', () => {
  for (const marker of ['EVIDENCE_IDEMPOTENCY_KEY_INVALID','EVIDENCE_OPERATION_FENCED','EVIDENCE_OPERATION_BUSY_QUIESCENT_OWNER_RECOVERY_REQUIRED','EVIDENCE_AUTHORIZATION_STALE','EVIDENCE_CHECKPOINT_IMMUTABLE','EVIDENCE_CLEANUP_DISABLED']) assert.ok(sql.includes(marker), marker)
})
