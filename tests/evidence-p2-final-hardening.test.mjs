import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {fixture,read,call,snapshot,owner,session,old,next,candidate} from './fixtures/evidence-mapping-p2-lab.mjs'
import {rpcFixture,prepare,action,preview,transaction} from './fixtures/evidence-v2-p2-rpc-lab.mjs'
const verification='a8f2ecdc-3887-4363-b8b5-c60c21190748'
const changes=[
 `delete from public.commerce_seo_portfolio_release_events where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set id='99999999-9999-4999-8999-999999999999' where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set commit_sha=repeat('f',40) where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set qa_status='NOT_VERIFIED' where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set qa_status='FAILED' where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set repository='wrong/repo' where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set evidence=jsonb_set(evidence,'{github_ref}','"wrong-branch"') where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set evidence=evidence-'receipt_checksum_verified' where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set evidence=jsonb_set(evidence,'{production_verification_pending}','true') where id='${verification}'`,
 `update public.commerce_seo_portfolio_release_events set evidence=jsonb_set(evidence,'{worker_version}','"wrong-version"') where id='${verification}'`,
 `delete from public.commerce_seo_portfolio_release_events where id='3d6ed7cb-3ab2-401b-9c41-394c13e8896a'`,
 `insert into public.commerce_seo_portfolio_release_events select '99999999-9999-4999-8999-999999999999',site_id,repository,commit_sha,environment,'DEPLOY_SUCCEEDED',provider,'unverified-new-deployment',event_at+interval '1 second','NOT_VERIFIED','{}',received_at+interval '1 second' from public.commerce_seo_portfolio_release_events where id='${verification}'`,
 `insert into public.commerce_seo_portfolio_release_events select '99999999-9999-4999-8999-999999999999',site_id,repository,'${old}',environment,'ROLLBACK_VERIFIED',provider,'new-rollback',event_at+interval '1 second','PASSED','{}',received_at+interval '1 second' from public.commerce_seo_portfolio_release_events where id='${verification}'`,
 `insert into public.commerce_seo_portfolio_release_events select '99999999-9999-4999-8999-999999999999',site_id,'wrong/repo',commit_sha,environment,'DEPLOY_REQUESTED',provider,'ambiguous-same-time',event_at,'NOT_VERIFIED','{}',received_at from public.commerce_seo_portfolio_release_events where id='${verification}'`,
 `alter table public.commerce_seo_portfolio_release_events disable row level security`,
 `grant update on public.commerce_seo_portfolio_release_events to authenticated`,
 `update public.commerce_seo_portfolio_release_events set qa_status='FAILED' where id='3d6ed7cb-3ab2-401b-9c41-394c13e8896a'`
]
test('installation rejects exact-record/SHA/repo/branch/QA/proof drift, newer unverified deployment and rollback',async()=>{
 const db=await fixture();try{const clean=await db.query('select * from public.commerce_seo_portfolio_release_events');for(const change of changes){await db.exec('begin');await db.exec(change);await db.exec('commit');await assert.rejects(db.exec(await candidate()),undefined,change);await db.exec('rollback');assert.equal((await db.query(`select to_regprocedure('evidence_internal.assert_p2_production_verified()') value`)).rows[0].value,null);await db.exec('delete from public.commerce_seo_portfolio_release_events');for(const r of clean.rows)await db.query(`insert into public.commerce_seo_portfolio_release_events select * from jsonb_populate_record(null::public.commerce_seo_portfolio_release_events,$1::jsonb)`,[JSON.stringify(r)]);await db.exec('alter table public.commerce_seo_portfolio_release_events enable row level security;revoke all on public.commerce_seo_portfolio_release_events from authenticated;')}}finally{await db.close()}
})
test('runtime/idempotent Mapping RPC rechecks the same ledger guard after installation',async()=>{
 const db=await fixture();try{await db.exec(await candidate());const before=await snapshot(db);for(const change of changes){await db.exec('begin');await db.exec(change);await db.exec('savepoint drift');await db.exec('set local role authenticated');await db.query(`select set_config('request.jwt.claims',$1,true)`,[JSON.stringify({sub:owner,session_id:session})]);await assert.rejects(db.query(`select public.evidence_publisher_review_mapping($1)`,[next]),undefined,change);await db.exec('rollback');assert.deepEqual(await snapshot(db),before)}await call(db);await db.exec(changes[11]);await assert.rejects(call(db));assert.equal((await db.query('select count(*) n from evidence_internal.mapping_review_history_p2')).rows[0].n,1)}finally{await db.close()}
})
test('transaction rollback removes uncommitted mapping/history writes',async()=>{
 const db=await fixture();try{await db.exec(await candidate());const before=await snapshot(db);await db.exec('begin;set local role authenticated');await db.query(`select set_config('request.jwt.claims',$1,true)`,[JSON.stringify({sub:owner,session_id:session})]);await db.query(`select public.evidence_publisher_review_mapping($1)`,[next]);await db.exec('rollback');assert.deepEqual(await snapshot(db),before);assert.equal((await db.query('select count(*) n from evidence_internal.mapping_review_history_p2')).rows[0].n,0)}finally{await db.close()}
})
test('real public V2 RPC appends new-target Owner review; old history unchanged; stale review and ticket replay fail',async()=>{
 const db=await rpcFixture();try{const historical=(await snapshot(db)).reviews;await prepare(db);const input=await preview(db);const result=await action(db,'APPROVE',input);assert.deepEqual(result,{status:'REVIEWED_PRIVATE_ONLY',media_public:false,public_release:false,production_deployed:false});const rows=(await snapshot(db)).reviews;assert.equal(rows.length,2);assert.deepEqual(rows.find(x=>x.target_base_sha===old),historical[0]);await assert.rejects(action(db,'APPROVE',input));const again=await preview(db,'d'.repeat(64));await assert.rejects(action(db,'APPROVE',again),{code:'23505'});assert.equal((await snapshot(db)).reviews.length,2);await assert.rejects(transaction(db,()=>db.query(`select evidence_internal.load_purchase_v2_snapshot($1)`,[historical[0].id])));assert.deepEqual((await snapshot(db)).reviews.find(x=>x.target_base_sha===old),historical[0])}finally{await db.close()}
})
test('V2 RPC approval denies ledger rollback/drift and stale target without consuming ticket or adding review',async()=>{
 const db=await rpcFixture();try{await prepare(db);const input=await preview(db);const before=(await snapshot(db)).reviews;await db.exec(changes[12]);await assert.rejects(action(db,'APPROVE',input));assert.deepEqual((await snapshot(db)).reviews,before);await db.exec(`delete from public.commerce_seo_portfolio_release_events where id='99999999-9999-4999-8999-999999999999'`);await db.query(`update public.commerce_evidence_page_source_mappings set expected_base_sha=$1`,[old]);await assert.rejects(action(db,'APPROVE',input));assert.deepEqual((await snapshot(db)).reviews,before)}finally{await db.close()}
})
test('post-review containment retains both reviews/history/index; unsafe old-index rollback is rejected',async()=>{
 const db=await rpcFixture();try{await prepare(db);await action(db,'APPROVE',await preview(db));const before=await snapshot(db);const history=(await db.query('select * from evidence_internal.mapping_review_history_p2')).rows;await db.exec(await read('release-candidates/evidence_p2_containment_rollback.sql'));const after=await snapshot(db);assert.deepEqual(after.reviews,before.reviews);assert.deepEqual(after.ledger,before.ledger);assert.equal(after.mapping[0].enabled,false);assert.equal(after.mapping[0].reviewed_at,before.mapping[0].reviewed_at);assert.deepEqual((await db.query('select * from evidence_internal.mapping_review_history_p2')).rows,history);await assert.rejects(call(db));await assert.rejects(action(db,'START'));await assert.rejects(db.exec(await read('release-candidates/evidence_p2_index_rollback_if_unused.sql')));await db.exec('rollback');assert.notEqual((await db.query(`select to_regclass('evidence_internal.purchase_v2_one_active_review_per_target') idx`)).rows[0].idx,null);assert.deepEqual((await snapshot(db)).reviews,before.reviews)}finally{await db.close()}
})
test('pre-review optional index rollback changes schema only; helper and history table retained',async()=>{
 const db=await fixture();try{const before=await snapshot(db);await db.exec(await candidate());await db.exec(await read('release-candidates/evidence_v2_target_rereview_p2.sql'));await db.exec(await read('release-candidates/evidence_p2_containment_rollback.sql'));await db.exec(await read('release-candidates/evidence_p2_index_rollback_if_unused.sql'));assert.deepEqual((await snapshot(db)).reviews,before.reviews);assert.notEqual((await db.query(`select to_regclass('evidence_internal.mapping_review_history_p2') v`)).rows[0].v,null);await assert.rejects(call(db))}finally{await db.close()}
})
test('public fixture omits real V2 review ID/time; accepted PR90 content stays exact',async()=>{
 const file=new URL('../../site/scripts/fixtures/evidence-p2-review-reference.json',import.meta.url);const data=JSON.parse(await fs.readFile(file,'utf8'));assert(!('v2_public_id' in data));assert(!('historical_reviewed_at' in data));assert.equal(data.target_sha_for_new_review,next)
 const {createHash}=await import('node:crypto');const content=await fs.readFile(new URL('../../site/src/content/services/รับซื้อโน๊ตบุ๊ค.md',import.meta.url));assert.equal(createHash('sha256').update(content).digest('hex'),'c4756136e8392d82a2f52ab2c4800decb517bacbbc7043fd9d338b82d1114a8c')
})
test('record RPC keeps its existing transaction/consent/privacy validation body exactly, adding only Production guard',async()=>{
 const original=await read('tests/fixtures/evidence-v2-existing-review-rpc.sql')
 const revised=await read('release-candidates/evidence_v2_target_rereview_p2.sql')
 const pattern=/CREATE OR REPLACE FUNCTION evidence_internal\.record_purchase_v2_review\([\s\S]*?end; \$function\$;/
 const normalize=s=>s.replaceAll('\r\n','\n')
 assert.equal(normalize(revised.match(pattern)[0]).replace(' perform evidence_internal.assert_p2_production_verified();\n',''),normalize(original.match(pattern)[0]))
})
