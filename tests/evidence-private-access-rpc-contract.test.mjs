import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const sql=readFileSync(new URL('../supabase/migrations/20261129063413_evidence_private_access_rpc_only.sql',import.meta.url),'utf8')
test('RPC is scoped to authenticated owner/admin current sessions',()=>{
  assert.match(sql,/SECURITY DEFINER[\s\S]*?SET search_path = ''/)
  assert.match(sql,/u\.role NOT IN \('owner','admin'\)/)
  assert.match(sql,/s\.id::text=\(auth\.jwt\(\)->>'session_id'\)/)
  assert.match(sql,/NOT e\.permission_confirmed/)
  assert.match(sql,/NOT e\.privacy_reviewed OR NOT i\.approved_for_public/)
  assert.match(sql,/CREATE FUNCTION public\.evidence_private_access\(p_image uuid,p_purpose text\)/)
  assert.match(sql,/SECURITY INVOKER/)
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.evidence_private_access\(uuid,text\) FROM PUBLIC,anon,authenticated,service_role/)
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.evidence_private_access\(uuid,text\) TO authenticated/)
})
test('migration is strictly additive and does not change legacy Storage policies',()=>{
  const statements=sql.split('\n').filter(line=>!line.trimStart().startsWith('--')).join('\n')
  assert.doesNotMatch(sql,/\b(?:DROP|TRUNCATE|DELETE FROM|UPDATE|ALTER TABLE|CREATE POLICY|ALTER POLICY|DROP POLICY|CREATE TRIGGER)\b/i)
  assert.doesNotMatch(sql,/GRANT\s+[^;]*\b(?:PUBLIC|anon|service_role)\s*;/i)
  assert.doesNotMatch(statements,/\b(storage\.objects|storage\.buckets)\b/)
  assert.doesNotMatch(sql,/CREATE\s+OR\s+REPLACE\s+FUNCTION/i)
})
