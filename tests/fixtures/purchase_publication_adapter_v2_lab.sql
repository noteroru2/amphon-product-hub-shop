-- Synthetic isolated PostgreSQL only. No real credentials or production data.
\set ON_ERROR_STOP on
begin;
create role anon; create role authenticated; create role service_role;
create schema auth; create schema evidence_internal;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('lab.actor',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id',current_setting('lab.session',true)) $$;
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create function evidence_internal.live_session() returns boolean language sql stable as $$select exists(select 1 from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>now()))$$;
create table public.profiles(id uuid primary key,active boolean,role text);
create table public.trade_evidence(id uuid primary key,kind text,status text,category text,brand text,model text,permission_confirmed boolean,privacy_reviewed boolean,transaction_verified boolean,approved_at timestamptz,transaction_verified_at timestamptz,transaction_verified_by uuid,updated_at timestamptz,occurred_on date,quantity int,transaction_amount numeric,deal_code text,verification_reference text);
create table public.trade_evidence_images(id uuid primary key,evidence_id uuid,storage_path text,approved_for_public boolean);
create table evidence_internal.operations(id uuid primary key,kind text,state text,digest text,consent_at timestamptz,key text,request_id uuid);
create table evidence_internal.media(key text primary key,sha256 text,etag text,written_at timestamptz,consent_at timestamptz,tombstone boolean,busy uuid,terminal_at timestamptz not null default now());
create table public.commerce_evidence_publication_requests(id uuid primary key,evidence_id uuid,image_id uuid,site_id text,page_path text,private_media_key text,claim_kind text,status text);
create table public.commerce_evidence_page_source_mappings(site_id text,page_path text,enabled boolean,reviewed_at timestamptz,reviewed_by uuid,expected_base_sha text,source_path text);
create table public.commerce_seo_sites(id text primary key,enabled boolean);
create table public.commerce_seo_portfolio_projects(site_id text primary key,mapping_status text,central_deploy_allowed boolean,production_repo text,production_branch text);
\ir ../../release-candidates/purchase_publication_reviews_v2.sql
\ir ../../release-candidates/purchase_publication_adapter_v2.sql
\ir ../../release-candidates/purchase_publication_preview_v2.sql
\ir ../../release-candidates/purchase_publication_runtime_v2.sql
insert into public.profiles values ('33333333-3333-4333-8333-333333333333',true,'owner');
insert into auth.sessions values ('77777777-7777-4777-8777-777777777777','33333333-3333-4333-8333-333333333333',now()+interval '1 day');
select set_config('lab.actor','33333333-3333-4333-8333-333333333333',true),set_config('lab.session','77777777-7777-4777-8777-777777777777',true);
insert into public.trade_evidence values ('11111111-1111-4111-8111-111111111111','purchase','APPROVED','notebook','Lenovo','IdeaPad',true,true,true,now()-interval '1 day',now()-interval '1 day','33333333-3333-4333-8333-333333333333',now()-interval '1 day',current_date-1,1,8000,'SYNTHETIC','SYNTHETIC-REF');
insert into public.trade_evidence_images values ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111/private.jpg',true);
insert into public.commerce_seo_sites values('amphon',true);
insert into public.commerce_seo_portfolio_projects values('amphon','VERIFIED',false,'noteroru2/amphon.co.th','release/cloudflare-unified-astro7-20261118');
insert into public.commerce_evidence_page_source_mappings values('amphon','/บริการ/รับซื้อโน๊ตบุ๊ค',true,now()-interval '1 day','33333333-3333-4333-8333-333333333333',repeat('a',40),'src/synthetic.md');
insert into public.commerce_evidence_publication_requests values('66666666-6666-4666-8666-666666666666','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','amphon','/บริการ/รับซื้อโน๊ตบุ๊ค','evidence/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webp','VERIFIED_TRANSACTION','DRAFT_PR_OPEN');
insert into evidence_internal.operations values('44444444-4444-4444-8444-444444444444','STAGE','DONE',repeat('b',64),now()-interval '1 day','evidence/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webp','66666666-6666-4666-8666-666666666666');
insert into evidence_internal.media values('evidence/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webp',repeat('b',64),'synthetic-etag',now()-interval '1 day',now()-interval '1 day',false,null,now()-interval '2 days');
create function evidence_internal.lab_record() returns uuid language sql as $$select evidence_internal.record_purchase_v2_review('44444444-4444-4444-8444-444444444444',repeat('b',64),repeat('a',40),'lenovo','อุบลราชธานี','STORE','Lenovo IdeaPad','RAM 8GB','','ตรวจรับแล้ว',true,true,true,true)$$;
do $$
declare rid uuid; s jsonb; ro text;
begin
 foreach ro in array array['anon','authenticated','service_role'] loop
  if has_function_privilege(ro,'evidence_internal.load_purchase_v2_snapshot(uuid)','execute') or has_function_privilege(ro,'evidence_internal.record_purchase_v2_review(uuid,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,boolean)','execute') or has_table_privilege(ro,'evidence_internal.purchase_publication_reviews_v2','select') then raise exception 'LEAKED_GRANT'; end if;
 end loop;
 update evidence_internal.operations set state='RUNNING';
 begin perform evidence_internal.lab_record();raise exception 'RUNNING_ACCEPTED';exception when sqlstate '22023' then null;end;
 update evidence_internal.operations set state='DONE';
 update public.commerce_evidence_publication_requests set claim_kind='ASSESSMENT_ONLY';
 begin perform evidence_internal.lab_record();raise exception 'ASSESSMENT_ACCEPTED';exception when sqlstate '22023' then null;end;
 update public.commerce_evidence_publication_requests set claim_kind='VERIFIED_TRANSACTION';
 update public.trade_evidence set kind='sale';
 begin perform evidence_internal.lab_record();raise exception 'SALE_ACCEPTED';exception when sqlstate '22023' then null;end;
 update public.trade_evidence set kind='purchase';
 update evidence_internal.media set tombstone=true;
 begin perform evidence_internal.lab_record();raise exception 'TOMBSTONE_ACCEPTED';exception when sqlstate '22023' then null;end;
 update evidence_internal.media set tombstone=false;
 update public.commerce_evidence_publication_requests set status='CANCELLED';
 begin perform evidence_internal.lab_record();raise exception 'CANCELLED_RECEIPT_ACCEPTED';exception when sqlstate '22023' then null;end;
 update public.commerce_evidence_publication_requests set status='DRAFT_PR_OPEN';
 update auth.sessions set not_after=now()-interval '1 day';
 begin perform evidence_internal.lab_record();raise exception 'EXPIRED_SESSION_ACCEPTED';exception when insufficient_privilege then null;end;
 update auth.sessions set not_after=now()+interval '1 day';
 rid:=evidence_internal.lab_record();
 s:=evidence_internal.load_purchase_v2_snapshot(rid);
 if s->'review'->>'id'<>rid::text or s->'receipt'->>'claim_kind'<>'VERIFIED_TRANSACTION' or s->'targets'->0->>'expected_base_sha'<>repeat('a',40) then raise exception 'WRONG_SNAPSHOT';end if;
 begin perform evidence_internal.lab_record();raise exception 'DUPLICATE_ACCEPTED';exception when unique_violation then null;end;
 update public.commerce_evidence_page_source_mappings set expected_base_sha=repeat('c',40);
 begin perform evidence_internal.load_purchase_v2_snapshot(rid);raise exception 'MAPPING_DRIFT_ACCEPTED';exception when sqlstate '22023' then null;end;
 update public.commerce_evidence_page_source_mappings set expected_base_sha=repeat('a',40);
 update public.trade_evidence set permission_confirmed=false;
 begin perform evidence_internal.load_purchase_v2_snapshot(rid);raise exception 'CONSENT_REVOKED_ACCEPTED';exception when sqlstate '22023' then null;end;
 update public.trade_evidence set permission_confirmed=true;
 update evidence_internal.purchase_publication_reviews_v2 set revoked_at=now() where id=rid;
 begin perform evidence_internal.load_purchase_v2_snapshot(rid);raise exception 'REVIEW_REVOKED_ACCEPTED';exception when sqlstate '22023' then null;end;
end $$;
do $$
declare s jsonb; ro text; eid uuid:='11111111-1111-4111-8111-111111111111';
begin
 foreach ro in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(ro,'evidence_internal.purchase_v2_preview_tickets','select') or has_function_privilege(ro,'evidence_internal.load_purchase_v2_stage(uuid)','execute') or has_function_privilege(ro,'evidence_internal.issue_purchase_v2_ticket(text,uuid,jsonb)','execute') or has_function_privilege(ro,'evidence_internal.consume_purchase_v2_ticket(text,uuid,jsonb)','execute') then raise exception 'PREVIEW_GRANT_LEAK'; end if;
 end loop;
 s:=evidence_internal.load_purchase_v2_stage(eid);
 if s->>'digest'<>repeat('b',64) or s->>'target_sha'<>repeat('a',40) then raise exception 'BAD_STAGE'; end if;
 perform evidence_internal.issue_purchase_v2_ticket(repeat('1',64),eid,s);
 -- Another live session for the same owner cannot consume the ticket.
 insert into auth.sessions values ('88888888-8888-4888-8888-888888888888','33333333-3333-4333-8333-333333333333',now()+interval '1 day');
 perform set_config('lab.session','88888888-8888-4888-8888-888888888888',true);
 begin perform evidence_internal.consume_purchase_v2_ticket(repeat('1',64),eid,s);raise exception 'CROSS_SESSION_ACCEPTED';exception when sqlstate '22023' then null;end;
 perform set_config('lab.session','77777777-7777-4777-8777-777777777777',true);
 perform evidence_internal.consume_purchase_v2_ticket(repeat('1',64),eid,s);
 begin perform evidence_internal.consume_purchase_v2_ticket(repeat('1',64),eid,s);raise exception 'REPLAY_ACCEPTED';exception when sqlstate '22023' then null;end;
 perform evidence_internal.issue_purchase_v2_ticket(repeat('2',64),eid,s);
 update evidence_internal.purchase_v2_preview_tickets set expires_at=clock_timestamp()-interval '1 second' where token_hash=repeat('2',64);
 begin perform evidence_internal.consume_purchase_v2_ticket(repeat('2',64),eid,s);raise exception 'EXPIRED_ACCEPTED';exception when sqlstate '22023' then null;end;
 perform evidence_internal.issue_purchase_v2_ticket(repeat('3',64),eid,s);
 update public.trade_evidence set updated_at=updated_at+interval '1 second';
 begin perform evidence_internal.consume_purchase_v2_ticket(repeat('3',64),eid,s);raise exception 'STALE_REVISION_ACCEPTED';exception when sqlstate '22023' then null;end;
 update public.trade_evidence set updated_at=updated_at-interval '1 second';
 perform evidence_internal.issue_purchase_v2_ticket(repeat('4',64),eid,s);
 begin
  perform evidence_internal.consume_purchase_v2_ticket(repeat('4',64),eid,s);
  raise exception 'SYNTHETIC_ROLLBACK' using errcode='22023';
 exception when sqlstate '22023' then null;end;
 if exists(select 1 from evidence_internal.purchase_v2_preview_tickets where token_hash=repeat('4',64) and consumed_at is not null) then raise exception 'CONSUMPTION_NOT_ROLLED_BACK';end if;
 update public.trade_evidence set permission_confirmed=false;
 begin perform evidence_internal.load_purchase_v2_stage(eid);raise exception 'WITHDRAWN_STAGE_ACCEPTED';exception when sqlstate '22023' then null;end;
 update public.trade_evidence set permission_confirmed=true;
end $$;
do $$
declare ro text; a jsonb;
begin
 foreach ro in array array['anon','authenticated','service_role'] loop
  if has_function_privilege(ro,'evidence_internal.verify_purchase_v2_actor()','execute') or pg_has_role(ro,'evidence_v2_runtime','MEMBER') or pg_has_role(ro,'evidence_v2_login','MEMBER') then raise exception 'RUNTIME_GRANT_LEAK';end if;
 end loop;
 if not pg_has_role('evidence_v2_login','evidence_v2_runtime','MEMBER') or exists(select 1 from pg_roles where rolname in ('evidence_v2_login','evidence_v2_runtime') and (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)) then raise exception 'RUNTIME_ROLE_INVALID';end if;
 if has_table_privilege('evidence_v2_runtime','evidence_internal.purchase_publication_reviews_v2','select') or has_table_privilege('evidence_v2_runtime','evidence_internal.purchase_v2_preview_tickets','insert') then raise exception 'RUNTIME_TABLE_GRANT';end if;
end $$;
set local role evidence_v2_runtime;
do $$
declare a jsonb;
begin
 a:=evidence_internal.verify_purchase_v2_actor();
 if a->>'owner_id'<>'33333333-3333-4333-8333-333333333333' or a->>'session_id'<>'77777777-7777-4777-8777-777777777777' then raise exception 'RUNTIME_OWNER_INVALID';end if;
end $$;
reset role;
update public.profiles set active=false where role='owner';
set local role evidence_v2_runtime;
do $$
begin
 begin perform evidence_internal.verify_purchase_v2_actor();raise exception 'INACTIVE_OWNER_ACCEPTED';exception when insufficient_privilege then null;end;
end $$;
reset role;
update public.profiles set active=true where role='owner';

-- Free-tier mechanical proof: realistic STAGE checkpoint and requester.
alter table public.commerce_evidence_publication_requests add column requested_by uuid;
alter table evidence_internal.operations add column checkpoints jsonb;
update public.commerce_evidence_publication_requests set requested_by='33333333-3333-4333-8333-333333333333';
update evidence_internal.operations set checkpoints=jsonb_build_object('object',jsonb_build_object('sha256',digest,'etag','synthetic-etag','bytes',93032));
\ir ../../release-candidates/purchase_publication_free_proof_v2.sql
do $$
declare ro text;
begin
 foreach ro in array array['anon','authenticated'] loop
  if has_function_privilege(ro,'public.evidence_v2_record_sharp_proof(uuid,uuid,text,text,integer,integer,integer,text,uuid,uuid,bigint)','execute') or has_function_privilege(ro,'evidence_internal.record_purchase_v2_sharp_proof(uuid,uuid,text,text,integer,integer,integer,text,uuid,uuid,bigint)','execute') or has_table_privilege(ro,'evidence_internal.purchase_v2_sharp_proofs','select') then raise exception 'FREE_PROOF_GRANT_LEAK';end if;
 end loop;
 if has_table_privilege('service_role','evidence_internal.purchase_v2_sharp_proofs','insert') then raise exception 'FREE_PROOF_DIRECT_WRITE';end if;
end $$;
-- Service-only proof may run without an Owner JWT; never synthesize one.
select set_config('lab.actor','',true);
set local role service_role;
do $$
declare r jsonb;
begin
 r:=public.evidence_v2_record_sharp_proof('66666666-6666-4666-8666-666666666666','44444444-4444-4444-8444-444444444444',repeat('b',64),'synthetic-etag',93032,720,1280,repeat('a',40),'77777777-7777-4777-8777-777777777777','88888888-8888-4888-8888-888888888888',1234);
 if r->>'status'<>'SHARP_PROOF_PRIVATE_ONLY' or r->>'media_public'<>'false' then raise exception 'FREE_PROOF_RECEIPT_INVALID';end if;
 begin
 perform public.evidence_v2_record_sharp_proof('66666666-6666-4666-8666-666666666666','44444444-4444-4444-8444-444444444444',repeat('b',64),'wrong-etag',93032,720,1280,repeat('a',40),'77777777-7777-4777-8777-777777777777','88888888-8888-4888-8888-888888888888',1234);
 raise exception 'BAD_ETAG_ACCEPTED';
 exception when sqlstate '22023' then null;end;
end $$;
reset role;
select set_config('lab.actor','33333333-3333-4333-8333-333333333333',true);
do $$
begin
 if not exists(select 1 from evidence_internal.purchase_v2_sharp_proofs p where p.snapshot=evidence_internal.load_purchase_v2_stage('11111111-1111-4111-8111-111111111111')) then raise exception 'PROOF_SNAPSHOT_DRIFT';end if;
 update public.trade_evidence set permission_confirmed=false;
 begin
 perform evidence_internal.record_purchase_v2_sharp_proof('66666666-6666-4666-8666-666666666666','44444444-4444-4444-8444-444444444444',repeat('b',64),'synthetic-etag',93032,720,1280,repeat('a',40),'77777777-7777-4777-8777-777777777777','88888888-8888-4888-8888-888888888888',1234);
 raise exception 'WITHDRAWN_PROOF_ACCEPTED';
 exception when sqlstate '22023' then null;end;
 update public.trade_evidence set permission_confirmed=true;
end $$;

-- Free Owner bridge: synthetic capability only, no actual secrets or JWTs.
\ir ../../release-candidates/purchase_publication_free_bridge_v2.sql
do $$
begin
 if has_function_privilege('anon','public.evidence_v2_free_review(text,uuid,text,jsonb)','execute') or has_function_privilege('service_role','public.evidence_v2_free_review(text,uuid,text,jsonb)','execute') or has_table_privilege('authenticated','evidence_internal.purchase_v2_free_policy','select') or has_table_privilege('authenticated','evidence_internal.purchase_v2_free_attempts','insert') or has_function_privilege('authenticated','evidence_internal.load_purchase_v2_free_bundle(uuid)','execute') then raise exception 'FREE_BRIDGE_GRANT_LEAK';end if;
end $$;
set local role authenticated;
do $$
begin
 begin perform public.evidence_v2_free_review('START','11111111-1111-4111-8111-111111111111',repeat('a',64),'{}');raise exception 'DISABLED_BRIDGE_ACCEPTED';exception when insufficient_privilege then null;end;
end $$;
reset role;
update evidence_internal.purchase_v2_free_policy set enabled=true,capability_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex');
set local role authenticated;
do $$
declare e uuid:='11111111-1111-4111-8111-111111111111'; cap text:=repeat('a',64); p jsonb; a jsonb; req jsonb; r jsonb; ticket text:=repeat('f',64);
begin
 begin perform public.evidence_v2_free_review('START',e,repeat('b',64),'{}');raise exception 'WRONG_CAP_ACCEPTED';exception when insufficient_privilege then null;end;
 p:=public.evidence_v2_free_review('START',e,cap,'{}');
 r:=public.evidence_v2_free_review('RECHECK',e,cap,jsonb_build_object('attempt_id',p->>'attempt_id'));
 if p is distinct from r then raise exception 'RECHECK_DRIFT';end if;
 r:=public.evidence_v2_free_review('ISSUE',e,cap,jsonb_build_object('attempt_id',p->>'attempt_id','ticket_hash',ticket));
 if r->>'status'<>'PREVIEW_PRIVATE_ONLY' then raise exception 'PREVIEW_RECEIPT';end if;
 begin perform public.evidence_v2_free_review('RECHECK',e,cap,jsonb_build_object('attempt_id',p->>'attempt_id'));raise exception 'FINISHED_ATTEMPT_ACCEPTED';exception when sqlstate '22023' then null;end;
 a:=public.evidence_v2_free_review('START',e,cap,'{}');
 req:=jsonb_build_object('attempt_id',a->>'attempt_id','ticket_hash',ticket,'digest',repeat('b',64),'fields',jsonb_build_object('brand','lenovo','province','อุบลราชธานี','method','STORE','title','Lenovo IdeaPad','specs','RAM 8GB','condition','','summary','ตรวจรับสินค้าแล้ว'),'attestations','[true,true,true,true]'::jsonb);
 perform set_config('lab.session','88888888-8888-4888-8888-888888888888',true);
 begin perform public.evidence_v2_free_review('APPROVE',e,cap,req);raise exception 'CROSS_SESSION_FREE_ACCEPTED';exception when sqlstate '22023' then null;end;
 perform set_config('lab.session','77777777-7777-4777-8777-777777777777',true);
 begin perform public.evidence_v2_free_review('APPROVE',e,cap,jsonb_set(req,'{fields,summary}','"0812345678"'));raise exception 'PRIVATE_TEXT_ACCEPTED';exception when sqlstate '22023' then null;end;
 r:=public.evidence_v2_free_review('APPROVE',e,cap,req);
 if r->>'status'<>'REVIEWED_PRIVATE_ONLY' or r->>'public_release'<>'false' or r->>'media_public'<>'false' then raise exception 'REVIEW_RECEIPT';end if;
 a:=public.evidence_v2_free_review('START',e,cap,'{}');
 begin perform public.evidence_v2_free_review('APPROVE',e,cap,jsonb_set(req,'{attempt_id}',to_jsonb(a->>'attempt_id')));raise exception 'FREE_TICKET_REPLAY_ACCEPTED';exception when sqlstate '22023' then null;end;
end $$;
reset role;
do $$
begin
 if (select used_total from evidence_internal.purchase_v2_free_policy where id)<>3 or (select used_today from evidence_internal.purchase_v2_free_policy where id)<>3 or (select count(*) from evidence_internal.purchase_publication_reviews_v2 where revoked_at is null)<>1 then raise exception 'FREE_BUDGET_OR_REVIEW_COUNT';end if;
end $$;
update evidence_internal.purchase_v2_free_policy set used_today=20;
set local role authenticated;
do $$
begin
 begin perform public.evidence_v2_free_review('START','11111111-1111-4111-8111-111111111111',repeat('a',64),'{}');raise exception 'DAILY_CAP_BYPASSED';exception when sqlstate '22023' then null;end;
end $$;
reset role;
update evidence_internal.purchase_v2_free_policy set used_today=0,used_total=100;
set local role authenticated;
do $$
begin
 begin perform public.evidence_v2_free_review('START','11111111-1111-4111-8111-111111111111',repeat('a',64),'{}');raise exception 'LIFETIME_CAP_BYPASSED';exception when sqlstate '22023' then null;end;
end $$;
reset role;
rollback;
\echo V2_PRIVATE_ADAPTER_LAB_PASS
