import {fixture,read,call,owner,session,page} from './evidence-mapping-p2-lab.mjs'
const request='88888888-8888-4888-8888-888888888890',key=`evidence/${owner}/${owner}.webp`,digest='c'.repeat(64)
const capability='a'.repeat(64)
async function rpcFixture(){
 const db=await fixture()
 await db.exec(await read('tests/fixtures/evidence-v2-rpc-lab-tables.sql'))
 await db.exec(`
 create table public.trade_evidence(id uuid primary key,kind text,category text,status text,transaction_verified boolean,transaction_verified_by uuid,permission_confirmed boolean,privacy_reviewed boolean,transaction_amount numeric,approved_at timestamptz,transaction_verified_at timestamptz,updated_at timestamptz,occurred_on date,quantity int,deal_code text,verification_reference text,brand text,model text);
 insert into public.trade_evidence values('${owner}','purchase','notebook','APPROVED',true,'${owner}',true,true,100,'2000-01-01','2000-01-01','2000-01-01','2000-01-01',1,'LAB-ONLY','SYNTHETIC-NON-TRANSACTION','apple','MacBook Lab');
 create table public.trade_evidence_images(id uuid primary key,evidence_id uuid,approved_for_public boolean,storage_path text);
 insert into public.trade_evidence_images values('${owner}','${owner}',true,'${owner}/synthetic.webp');
 alter table public.commerce_evidence_publication_requests add column evidence_id uuid,add column image_id uuid,add column site_id text,add column page_path text,add column private_media_key text,add column claim_kind text;
 update public.commerce_evidence_publication_requests set evidence_id='${owner}',image_id='${owner}',site_id='amphon',page_path='${page}',private_media_key='${key}',claim_kind='VERIFIED_TRANSACTION' where id='${request}';
 create table evidence_internal.media(key text primary key,sha256 text,consent_at timestamptz,busy uuid,tombstone boolean,written_at timestamptz,etag text);
 insert into evidence_internal.media values('${key}','${digest}','2000-01-01',null,false,'2000-01-01','"synthetic-etag"');
 create table evidence_internal.operations(id uuid primary key,request_id uuid,key text,kind text,state text,digest text,consent_at timestamptz);
 insert into evidence_internal.operations values('${session}','${request}','${key}','STAGE','DONE','${digest}','2000-01-01');
 update evidence_internal.purchase_publication_reviews_v2 set public_id='synthetic-historical-review',evidence_updated_at='2000-01-01',image_storage_path='${owner}/synthetic.webp',derivative_sha256='${digest}',target_page_path='${page}',source='OWNER_CHECKED_RECEIPT',goods_received=true,payment_confirmed=true,not_voided=true,visual_privacy_review=true,category='notebook',brand='apple',province='อุบลราชธานี',method='STORE',source_category='notebook',source_brand='apple',source_model='MacBook Lab',title='MacBook Lab historical',specs='Synthetic RAM',condition='Synthetic condition',summary='Synthetic receipt',reviewed_at='2000-01-02';
 insert into evidence_internal.purchase_v2_free_policy(id,enabled,capability_hash) values(true,true,encode(sha256(convert_to('${capability}','UTF8')),'hex'));
 `)
 await db.exec(await read('tests/fixtures/evidence-v2-existing-bridge-rpc.sql'))
 await db.exec(`revoke all on function public.evidence_v2_free_review(text,uuid,text,jsonb),evidence_internal.purchase_v2_free_bridge(text,uuid,text,jsonb) from public,anon,service_role;grant execute on function public.evidence_v2_free_review(text,uuid,text,jsonb),evidence_internal.purchase_v2_free_bridge(text,uuid,text,jsonb) to authenticated;`)
 return db
}
async function transaction(db,fn){
 await db.exec('begin;set local role authenticated')
 try{await db.query(`select set_config('request.jwt.claims',$1,true)`,[JSON.stringify({sub:owner,session_id:session})]);const result=await fn();await db.exec('commit');return result}catch(e){await db.exec('rollback');throw e}
}
async function action(db,name,input={}){return transaction(db,async()=> (await db.query(`select public.evidence_v2_free_review($1,$2::uuid,$3,$4::jsonb) value`,[name,owner,capability,JSON.stringify(input)])).rows[0].value)}
async function prepare(db){
 await db.exec(await read('release-candidates/evidence_publisher_mapping_reconcile_p2.sql'))
 await db.exec(await read('release-candidates/evidence_v2_target_rereview_p2.sql'))
 await call(db)
 const s=await transaction(db,async()=> (await db.query(`select evidence_internal.load_purchase_v2_stage($1) s`,[owner])).rows[0].s)
 // Synthetic proof row only; no image, Sharp job, external request or budget change.
 await db.query(`insert into evidence_internal.purchase_v2_sharp_proofs(stage_id,snapshot,digest,etag,bytes,width,height,target_sha,build_id,version_id,workflow_run_id) values($1,$2,$3,$4,100,48,32,$5,$6,$6,1)`,[session,JSON.stringify(s),digest,s.etag,s.target_sha,owner])
 return s
}
const fields={brand:'apple',province:'อุบลราชธานี',method:'STORE',title:'MacBook Lab new review',specs:'Synthetic RAM',condition:'Synthetic condition',summary:'Synthetic receipt'}
async function preview(db,ticket='b'.repeat(64)){
 const first=await action(db,'START');await action(db,'ISSUE',{attempt_id:first.attempt_id,ticket_hash:ticket})
 const approval=await action(db,'START')
 return {attempt_id:approval.attempt_id,ticket_hash:ticket,digest,fields,attestations:[true,true,true,true]}
}
export {rpcFixture,prepare,action,preview,transaction,fields,owner,session,request,digest}
