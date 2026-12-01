\set ON_ERROR_STOP on
-- Synthetic PostgreSQL fixture: representative P6 objects only, NOT production schema replay.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema evidence_internal;
grant usage on schema auth,evidence_internal to authenticated;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
create table public.profiles(id uuid primary key,role text not null,active boolean not null);
create table public.trade_evidence(id uuid primary key,status text,permission_confirmed boolean,privacy_reviewed boolean,approved_at timestamptz,transaction_verified boolean);
create table public.trade_evidence_images(id uuid primary key,evidence_id uuid,approved_for_public boolean,storage_path text);
create table public.commerce_seo_sites(id text primary key,enabled boolean);
create table public.commerce_seo_portfolio_projects(site_id text primary key,mapping_status text,central_deploy_allowed boolean,production_repo text,production_branch text);
create table public.commerce_evidence_page_source_mappings(site_id text,page_path text,enabled boolean,reviewed_at timestamptz,reviewed_by uuid,primary key(site_id,page_path));
create table public.commerce_evidence_publication_requests(id uuid default gen_random_uuid() primary key,evidence_id uuid,image_id uuid,site_id text,page_path text,private_media_key text,claim_kind text,requested_by uuid,status text,unique(evidence_id,image_id,site_id,page_path));
create table evidence_internal.media(key text primary key);
create table evidence_internal.operations(key text,state text);
create function evidence_internal.live_session() returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from auth.sessions where user_id=auth.uid() and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>now()))$$;
create function evidence_internal.source_access(p_image uuid,p_purpose text) returns jsonb language sql security definer set search_path='' as $$select jsonb_build_object('checked',true)$$;
create function evidence_internal.fixture_queue_guard() returns trigger language plpgsql security definer set search_path='' as $$begin insert into evidence_internal.media(key) values(new.private_media_key) on conflict do nothing;return new;end$$;
create trigger fixture_guard before insert or update on public.commerce_evidence_publication_requests for each row execute function evidence_internal.fixture_queue_guard();
alter table public.commerce_evidence_publication_requests enable row level security;
\ir ../../release-candidates/evidence_publisher_queue_rpc.sql
insert into profiles values ('11111111-1111-4111-8111-111111111111','owner',true),('22222222-2222-4222-8222-222222222222','admin',true);
insert into auth.sessions values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',now()+interval '1 hour'),('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222',now()+interval '1 hour');
insert into trade_evidence values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','APPROVED',true,true,now(),false);
insert into trade_evidence_images values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true,'synthetic');
insert into commerce_seo_sites values ('amphon',true);
insert into commerce_seo_portfolio_projects values ('amphon','VERIFIED',false,'synthetic/repo','main');
insert into commerce_evidence_page_source_mappings values ('amphon','/reviewed',true,now(),'11111111-1111-4111-8111-111111111111'),('amphon','/disabled',false,null,null);
do $$begin
 if has_function_privilege('anon','public.evidence_publisher_queue(text,jsonb)','EXECUTE') or has_function_privilege('service_role','public.evidence_publisher_queue(text,jsonb)','EXECUTE') or not has_function_privilege('authenticated','public.evidence_publisher_queue(text,jsonb)','EXECUTE') then raise exception 'ACL';end if;
end$$;
begin;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"33333333-3333-4333-8333-333333333333"}',true);
do $test$
declare p jsonb:='{"evidence_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","image_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","targets":[{"site_id":"amphon","page_path":"/reviewed"}]}'; a jsonb;b jsonb;
begin
 a:=public.evidence_publisher_queue('STAGE',p);b:=public.evidence_publisher_queue('STAGE',p);
 if a<>b or a->>'claim_kind'<>'ASSESSMENT_ONLY' or jsonb_array_length(a->'requests')<>1 then raise exception 'STAGE_IDEMPOTENCY';end if;
 begin perform public.evidence_publisher_queue('STAGE',jsonb_set(p,'{targets}', '[{"site_id":"amphon","page_path":"/reviewed"},{"site_id":"amphon","page_path":"/disabled"}]'));raise exception 'DISABLED_TARGET_ACCEPTED';exception when invalid_parameter_value then null;end;
 begin perform public.evidence_publisher_queue('STAGE',jsonb_set(p,'{targets}', '[{"site_id":"amphon","page_path":"/reviewed"},{"site_id":"amphon","page_path":"/reviewed"}]'));raise exception 'DUPLICATE_ACCEPTED';exception when invalid_parameter_value then null;end;
 perform set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","session_id":"44444444-4444-4444-8444-444444444444"}',true);
 begin perform public.evidence_publisher_queue('STAGE',p);raise exception 'ADMIN_ACCEPTED';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"55555555-5555-4555-8555-555555555555"}',true);
 begin perform public.evidence_publisher_queue('STAGE',p);raise exception 'MISSING_SESSION_ACCEPTED';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"33333333-3333-4333-8333-333333333333"}',true);
 if public.evidence_publisher_queue('CANCEL',jsonb_build_object('request_id',a->'requests'->0->>'id'))->>'status'<>'CANCELLED' then raise exception 'CANCEL_FAILED';end if;
 begin perform public.evidence_publisher_queue('STAGE',p);raise exception 'CANCELLED_REQUEUED';exception when invalid_parameter_value then null;end;
end $test$;
reset role;
do $$begin if (select count(*) from commerce_evidence_publication_requests)<>1 then raise exception 'QUEUE_COUNT';end if;end$$;
rollback;
select 'P7 SYNTHETIC POSTGRES QUEUE RPC PASS' as result;
