import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const sql=readFileSync(new URL('../release-candidates/evidence_storage_consent_cutover.sql',import.meta.url),'utf8')
test('unapplied candidate restricts source image GET to current-session consent',()=>{
 assert.match(sql,/evidence_internal\.source_read_allowed\(p_path text\)/)
 assert.match(sql,/evidence_internal\.live_session\(\)/)
 assert.match(sql,/e\.permission_confirmed/)
 assert.match(sql,/create policy evidence_source_private_boundary on storage\.objects as restrictive for select to authenticated/i)
 assert.match(sql,/storage\.allow_only_operation\('object\.get_authenticated'\)/)
 assert.match(sql,/storage\.allow_only_operation\('object\.list'\)/)
})
test('candidate does not remove/replace original Storage policies or modify customer records',()=>{
 const statements=sql.split('\n').filter(x=>!x.trimStart().startsWith('--')).join('\n')
 assert.doesNotMatch(statements,/\b(?:DROP POLICY|ALTER POLICY|DROP TABLE|DELETE FROM|TRUNCATE|UPDATE)\b/i)
 assert.match(sql,/create policy evidence_source_anon_denial/i)
})
