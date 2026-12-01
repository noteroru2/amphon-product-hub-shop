\set ON_ERROR_STOP on
-- Synthetic public fixtures + exact production P6 helper function definitions and journal table DDL. NOT a full production schema restore.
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
create table evidence_internal.media (
 key text primary key check(key ~ '^evidence/[0-9a-f-]{36}/[0-9a-f-]{36}[.]webp$'),
 busy uuid, tombstone boolean not null default false,
 sha256 text, etag text, written_at timestamptz, consent_at timestamptz,
 terminal_at timestamptz not null default now()
);
create table evidence_internal.operations (
 id uuid primary key default gen_random_uuid(), op_key text unique not null,
 kind text not null check(kind in ('STAGE','PR','DELETE')), key text not null references evidence_internal.media(key),
 request_id uuid, fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
 digest text, consent_at timestamptz, approval_id uuid, token uuid not null,
 state text not null default 'RUNNING' check(state in ('RUNNING','UNCERTAIN','DONE','BLOCKED')), recovered boolean not null default false,
 checkpoints jsonb not null default '{}', created_at timestamptz not null default now()
);
create table evidence_internal.approvals (
 id uuid primary key default gen_random_uuid(), kind text not null check(kind in ('RECOVER','DELETE')),
 key text not null references evidence_internal.media(key), operation_id uuid,
 etag text, owner_id uuid not null, owner_session uuid not null, quiescent boolean not null default false,
 created_at timestamptz not null default now(), revoked_at timestamptz,
 expires_at timestamptz not null default now()+interval '15 minutes', used boolean not null default false
);
create table evidence_internal.audit (
 id bigint generated always as identity primary key, operation_id uuid,
 event text not null, at timestamptz not null default now()
);
create table evidence_internal.policy (
 id boolean primary key default true check(id), cleanup_enabled boolean not null default false,
 retention_seconds integer not null default 604800 check(retention_seconds>=86400)
);
create index evidence_active_media_references on public.commerce_evidence_publication_requests(private_media_key)
 where status<>'CANCELLED';
create index evidence_operation_audit_order on evidence_internal.audit(operation_id,id);
create index evidence_operations_by_request on evidence_internal.operations(request_id);
insert into evidence_internal.policy(id) values(true);
alter table evidence_internal.media enable row level security;
alter table evidence_internal.operations enable row level security;
alter table evidence_internal.approvals enable row level security;
alter table evidence_internal.audit enable row level security;
alter table evidence_internal.policy enable row level security;
revoke all on table evidence_internal.media, evidence_internal.operations, evidence_internal.approvals, evidence_internal.audit, evidence_internal.policy from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION evidence_internal.live_session()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM auth.sessions s
       WHERE s.user_id=auth.uid()
         AND s.id::text=(auth.jwt()->>'session_id')
         AND (s.not_after IS NULL OR s.not_after > now())
     )
$function$;
CREATE OR REPLACE FUNCTION evidence_internal.source_access(p_image uuid, p_purpose text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 e public.trade_evidence;
 i public.trade_evidence_images;
 u public.profiles;
BEGIN
 SELECT * INTO u FROM public.profiles WHERE id=auth.uid();
 IF u.id IS NULL OR NOT u.active OR u.role NOT IN ('owner','admin')
    OR NOT evidence_internal.live_session()
    OR p_purpose NOT IN ('PREVIEW','EXPORT')
 THEN RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED'; END IF;

 SELECT * INTO i FROM public.trade_evidence_images WHERE id=p_image;
 SELECT * INTO e FROM public.trade_evidence WHERE id=i.evidence_id;
 IF e.id IS NULL OR i.id IS NULL
    OR NOT e.permission_confirmed
    OR e.status='ARCHIVED'
    OR i.storage_path IS NULL
    OR i.storage_path NOT LIKE e.id::text||'/%'
    OR i.storage_path !~ '^[0-9a-f-]{36}/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp)$'
 THEN RAISE EXCEPTION 'EVIDENCE_CONSENT_REVOKED'; END IF;

 IF p_purpose='EXPORT'
    AND (u.role<>'owner' OR e.status<>'APPROVED'
         OR NOT e.privacy_reviewed OR NOT i.approved_for_public
         OR e.approved_at IS NULL)
 THEN RAISE EXCEPTION 'EVIDENCE_EXPORT_REVIEW_REQUIRED'; END IF;

 RETURN jsonb_build_object('storage_path',i.storage_path,
   'version',jsonb_build_array(
     u.id,u.role,u.active,e.id,e.status,e.permission_confirmed,
     e.privacy_reviewed,e.approved_at,i.id,i.approved_for_public,i.storage_path));
END $function$;
CREATE OR REPLACE FUNCTION evidence_internal.queue_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k text; m evidence_internal.media;
begin
 if tg_op='UPDATE' and (new.private_media_key,new.image_id,new.evidence_id) is distinct from
   (old.private_media_key,old.image_id,old.evidence_id) then raise exception 'EVIDENCE_IDENTITY_IMMUTABLE'; end if;
 k:=case when tg_op='DELETE' then old.private_media_key else new.private_media_key end;
 insert into evidence_internal.media(key) values(k) on conflict do nothing;
 select * into m from evidence_internal.media where key=k for update;
 if tg_op<>'DELETE' and m.tombstone and (tg_op='INSERT' or new.status<>'CANCELLED') then
  raise exception 'EVIDENCE_KEY_RETIRED'; end if;
 if tg_op='DELETE' or new.status='CANCELLED' then
  update evidence_internal.media set terminal_at=now() where key=k;
 end if;
 if tg_op='DELETE' then return old; else return new; end if;
end $function$;
create trigger evidence_recovery_queue_guard before insert or update or delete on public.commerce_evidence_publication_requests for each row execute function evidence_internal.queue_guard();
alter table public.commerce_evidence_publication_requests enable row level security;
\ir ../../release-candidates/evidence_publisher_queue_rpc.sql
insert into profiles values ('11111111-1111-4111-8111-111111111111','owner',true),('22222222-2222-4222-8222-222222222222','admin',true);
insert into auth.sessions values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',now()+interval '1 hour'),('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222',now()+interval '1 hour');
insert into trade_evidence values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','APPROVED',true,true,now(),false);
insert into trade_evidence_images values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg');
insert into commerce_seo_sites values ('amphon',true);
insert into commerce_seo_portfolio_projects values ('amphon','VERIFIED',false,'synthetic/repo','main');
insert into commerce_evidence_page_source_mappings values ('amphon','/reviewed',true,now(),'11111111-1111-4111-8111-111111111111'),('amphon','/disabled',false,null,null);
do $$begin
 if has_function_privilege('anon','public.evidence_publisher_queue(text,jsonb)','EXECUTE') or has_function_privilege('service_role','public.evidence_publisher_queue(text,jsonb)','EXECUTE') or not has_function_privilege('authenticated','public.evidence_publisher_queue(text,jsonb)','EXECUTE') then raise exception 'ACL';end if;
end$$;
begin;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"33333333-3333-4333-8333-333333333333"}',true);
do $$begin
 begin perform public.evidence_publisher_queue('STAGE','{"evidence_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","image_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","targets":[{"site_id":"amphon","page_path":"/reviewed"}]}');raise exception 'DARK_RPC_ACCEPTED';exception when insufficient_privilege then null;end;
end$$;
reset role;
update evidence_internal.policy set publisher_queue_enabled=true where id;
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
update public.trade_evidence set permission_confirmed=false;
set local role authenticated;
do $$begin
 begin perform public.evidence_publisher_queue('STAGE','{"evidence_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","image_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","targets":[{"site_id":"amphon","page_path":"/reviewed"}]}');raise exception 'REVOKED_CONSENT_ACCEPTED';exception when invalid_parameter_value then null;end;
end$$;
reset role;
do $$begin if (select count(*) from commerce_evidence_publication_requests)<>1 then raise exception 'QUEUE_COUNT';end if;end$$;
rollback;
select 'P7 SYNTHETIC POSTGRES QUEUE RPC PASS' as result;
