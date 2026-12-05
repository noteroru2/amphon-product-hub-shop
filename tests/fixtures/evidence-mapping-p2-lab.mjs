// Offline PostgreSQL/WASM lab only; no URL, credentials or hosted DB adapter.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
const {PGlite}=await import(process.env.P2_PGLITE_MODULE||'@electric-sql/pglite')
const root=new URL('../../',import.meta.url)
const read=p=>fs.readFile(new URL(p,root),'utf8')
const old='1df9f78a50a92e032fb0e6a675759e980c015266',next='e570dbe08c04131c251ff0ab5841540fc2dc4ff8'
const owner='11111111-1111-4111-8111-111111111111',admin='22222222-2222-4222-8222-222222222222',other='66666666-6666-4666-8666-666666666666',session='33333333-3333-4333-8333-333333333333'
const page=encodeURI('/บริการ/รับซื้อโน๊ตบุ๊ค')
async function fixture(){
 const db=new PGlite()
 await db.exec(`
 create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;
 create schema auth;create schema evidence_internal;grant usage on schema auth,evidence_internal to anon,authenticated,service_role;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create table public.profiles(id uuid primary key,role text,active boolean);
 create table evidence_internal.policy(id boolean primary key,cleanup_enabled boolean,publisher_queue_enabled boolean);
 insert into evidence_internal.policy values(true,false,false);
 create table public.commerce_seo_sites(id text primary key,enabled boolean);
 insert into public.commerce_seo_sites values('amphon',true);
 create table public.commerce_seo_portfolio_projects(site_id text primary key,mapping_status text,central_deploy_allowed boolean,production_repo text,production_branch text,mapping_evidence text,updated_at timestamptz);
 insert into public.commerce_seo_portfolio_projects values('amphon','VERIFIED',false,'noteroru2/amphon.co.th','release/cloudflare-unified-astro7-20261118','historical P1 unchanged','2026-12-02');
 create table public.commerce_evidence_page_source_mappings(site_id text,page_path text,source_path text,insert_before text,expected_base_sha text,enabled boolean,reviewed_by uuid,reviewed_at timestamptz,primary key(site_id,page_path));
 insert into public.commerce_evidence_page_source_mappings values('amphon','${page}','src/content/services/รับซื้อโน๊ตบุ๊ค.md','## ส่งรูปเช็กราคาโน๊ตบุ๊คก่อนตัดสินใจ','${old}',false,'${owner}','2000-01-02T00:00:00Z');
 create table public.commerce_evidence_publication_requests(id uuid primary key,status text);
 insert into public.commerce_evidence_publication_requests values('88888888-8888-4888-8888-888888888885','DRAFT_PR_OPEN'),('88888888-8888-4888-8888-888888888890','DRAFT_PR_OPEN');
 create table evidence_internal.purchase_publication_reviews_v2(id uuid primary key default gen_random_uuid(),evidence_id uuid,image_id uuid,stage_operation_id uuid,target_base_sha text,reviewed_by uuid,reviewed_at timestamptz default now(),revoked_at timestamptz);
 create unique index purchase_v2_one_active_review on evidence_internal.purchase_publication_reviews_v2(evidence_id,image_id,stage_operation_id) where revoked_at is null;
 insert into evidence_internal.purchase_publication_reviews_v2(evidence_id,image_id,stage_operation_id,target_base_sha,reviewed_by) values('${owner}','${owner}','${session}','${old}','${owner}');
 alter table evidence_internal.policy enable row level security;
 alter table public.commerce_evidence_page_source_mappings enable row level security;
 alter table evidence_internal.purchase_publication_reviews_v2 enable row level security;
 revoke all on evidence_internal.policy,public.commerce_evidence_page_source_mappings,evidence_internal.purchase_publication_reviews_v2 from public,anon,authenticated,service_role;
 create function evidence_internal.live_session() returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and exists(select 1 from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>now()))$$;
 insert into public.profiles values('${owner}','owner',true),('${admin}','admin',true),('${other}','owner',true);
 insert into auth.sessions values('${session}','${owner}',null),('44444444-4444-4444-8444-444444444444','${admin}',null),('77777777-7777-4777-8777-777777777777','${other}',null);
 `)
 const p1=await read('release-candidates/evidence_publisher_mapping_reconcile_p1.sql')
 const fn=p1.slice(p1.indexOf('create or replace function'),p1.indexOf('end $review$;')+'end $review$;'.length)
 await db.exec(fn)
 await db.exec(`create function public.evidence_publisher_review_mapping(p_expected_sha text) returns jsonb language sql security invoker set search_path='' as $$select evidence_internal.review_publisher_mapping(p_expected_sha)$$;
 revoke all on function evidence_internal.review_publisher_mapping(text),public.evidence_publisher_review_mapping(text) from public,anon,service_role;
 grant execute on function evidence_internal.review_publisher_mapping(text),public.evidence_publisher_review_mapping(text) to authenticated;`)
 await db.exec(await read('tests/fixtures/evidence-p2-production-ledger.sql'))
 await db.exec(await read('tests/fixtures/evidence-v2-existing-review-rpc.sql'))
 await db.exec(`revoke all on function evidence_internal.record_purchase_v2_review(uuid,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,boolean) from public,anon,authenticated,service_role;`)
 return db
}
const candidate=()=>read('release-candidates/evidence_publisher_mapping_reconcile_p2.sql')
async function call(db,role='authenticated',sub=owner,sid=session,sha=next){
 await db.exec(`begin;set local role ${role};`)
 try{await db.query(`select set_config('request.jwt.claims',$1,true)`,[JSON.stringify({sub,session_id:sid})]);const r=await db.query(`select public.evidence_publisher_review_mapping($1) result`,[sha]);await db.exec('commit');return r.rows[0].result}
 catch(e){await db.exec('rollback');throw e}
}
async function snapshot(db){return (await db.query(`select jsonb_build_object('mapping',(select jsonb_agg(to_jsonb(m)) from public.commerce_evidence_page_source_mappings m),'policy',(select jsonb_agg(to_jsonb(p)) from evidence_internal.policy p),'reviews',(select jsonb_agg(to_jsonb(v)) from evidence_internal.purchase_publication_reviews_v2 v),'ledger',(select jsonb_agg(to_jsonb(r)) from public.commerce_evidence_publication_requests r),'registry',(select jsonb_agg(to_jsonb(p)) from public.commerce_seo_portfolio_projects p)) value`)).rows[0].value}

export {fixture,call,snapshot,read,old,next,owner,admin,other,session,page,candidate}
