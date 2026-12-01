-- P7 dark install: exact candidate verified by owner in isolated restored schema.
do $preflight$
begin
 if (select max(version) from supabase_migrations.schema_migrations) is distinct from '20261201161120'
 or (select count(*) from evidence_internal.policy where id and not cleanup_enabled)<>1
 or exists(select 1 from evidence_internal.operations)
 or exists(select 1 from evidence_internal.media)
 or exists(select 1 from evidence_internal.approvals)
 or exists(select 1 from public.commerce_evidence_publication_requests)
 or exists(select 1 from public.commerce_evidence_page_source_mappings where enabled)
 or (select count(*) from pg_policies where schemaname='storage' and tablename='objects')<>6
 or (select count(*) from storage.migrations)<>82
 or to_regprocedure('public.evidence_publisher_queue(text,jsonb)') is not null
 or to_regprocedure('evidence_internal.publisher_queue(text,jsonb)') is not null
 or exists(select 1 from information_schema.columns where table_schema='evidence_internal' and table_name='policy' and column_name='publisher_queue_enabled')
 or not has_schema_privilege('authenticated','evidence_internal','USAGE')
 or has_schema_privilege('anon','evidence_internal','USAGE')
 or has_table_privilege('authenticated','evidence_internal.policy','UPDATE')
 or has_table_privilege('authenticated','public.commerce_evidence_publication_requests','INSERT')
 or not (select relrowsecurity from pg_class where oid='public.commerce_evidence_publication_requests'::regclass)
 or not exists(select 1 from pg_trigger where tgrelid='public.commerce_evidence_publication_requests'::regclass and tgname='evidence_recovery_queue_guard' and tgenabled='O')
 then raise exception 'P7_DARK_BASELINE_DRIFT';end if;
end $preflight$;
-- CANDIDATE ONLY. No production migration until exact-schema rehearsal + review.
-- Requires P6 source_access(), live_session(), durable media and queue_guard().
-- Queue admission/cancel under the caller's real authenticated JWT; no service key at ingress.
-- The direct PostgREST RPC must remain dark even if a caller bypasses the Worker.
alter table evidence_internal.policy add column publisher_queue_enabled boolean not null default false;
create function evidence_internal.publisher_queue(p_action text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $rpc$
declare actor uuid:=auth.uid(); e public.trade_evidence; i public.trade_evidence_images;
 q public.commerce_evidence_publication_requests; t jsonb; sid text; path text;
 claim text; media_key text; receipts jsonb:='[]'::jsonb; target_keys text[]:=array[]::text[];
begin
 if actor is null or not evidence_internal.live_session() then
  raise exception 'PUBLISHER_FORBIDDEN' using errcode='42501';
 end if;
 -- Lock active session and role during this short transaction. No raw JWT stored.
 perform 1 from auth.sessions s where s.user_id=actor and s.id::text=auth.jwt()->>'session_id'
   and (s.not_after is null or s.not_after>now()) for share;
 if not found then raise exception 'PUBLISHER_FORBIDDEN' using errcode='42501'; end if;
 perform 1 from public.profiles where id=actor and active and role='owner' for share;
 if not found then raise exception 'PUBLISHER_FORBIDDEN' using errcode='42501'; end if;
 if p_input is null or jsonb_typeof(p_input)<>'object' or octet_length(p_input::text)>16000
    or p_action is null or p_action not in ('STAGE','CANCEL') then
  raise exception 'PUBLISHER_INPUT_INVALID' using errcode='22023';
 end if;
 -- Lock the gate so a disable waits for already-admitted transactions.
 perform 1 from evidence_internal.policy where id and publisher_queue_enabled for share;
 if not found then raise exception 'PUBLISHER_DISABLED' using errcode='42501'; end if;
 if p_action='CANCEL' then
  if coalesce(p_input->>'request_id','') !~ '^[0-9a-fA-F-]{36}$' then
   raise exception 'PUBLISHER_INPUT_INVALID' using errcode='22023'; end if;
  select * into q from public.commerce_evidence_publication_requests where id=(p_input->>'request_id')::uuid;
  if q.id is null or q.status<>'PENDING_SOURCE_PR' then raise exception 'PUBLISHER_REVIEW_REQUIRED' using errcode='22023'; end if;
  perform 1 from evidence_internal.media where key=q.private_media_key for update;
  if not found then raise exception 'PUBLISHER_REVIEW_REQUIRED' using errcode='22023'; end if;
  if exists(select 1 from evidence_internal.operations where key=q.private_media_key and state in ('RUNNING','UNCERTAIN','BLOCKED')) then
   raise exception 'PUBLISHER_REVIEW_REQUIRED' using errcode='22023'; end if;
  update public.commerce_evidence_publication_requests set status='CANCELLED'
   where id=q.id and status='PENDING_SOURCE_PR' and private_media_key=q.private_media_key;
  if not found then raise exception 'PUBLISHER_REVIEW_REQUIRED' using errcode='22023'; end if;
  return jsonb_build_object('status','CANCELLED');
 end if;
 if coalesce(p_input->>'evidence_id','') !~ '^[0-9a-fA-F-]{36}$'
    or coalesce(p_input->>'image_id','') !~ '^[0-9a-fA-F-]{36}$'
    or jsonb_typeof(p_input->'targets') is distinct from 'array' then
  raise exception 'PUBLISHER_INPUT_INVALID' using errcode='22023'; end if;
 if jsonb_array_length(p_input->'targets') not between 1 and 14 then
  raise exception 'PUBLISHER_INPUT_INVALID' using errcode='22023'; end if;
 select * into e from public.trade_evidence where id=(p_input->>'evidence_id')::uuid for share;
 select * into i from public.trade_evidence_images where id=(p_input->>'image_id')::uuid for share;
 if e.id is null or i.id is null or i.evidence_id is distinct from e.id or e.status is distinct from 'APPROVED'
    or e.approved_at is null or e.permission_confirmed is not true or e.privacy_reviewed is not true or i.approved_for_public is not true then
  raise exception 'PUBLISHER_REVIEW_REQUIRED' using errcode='22023'; end if;
 -- The same live consent/image authorization used for the private-media EXPORT.
 perform evidence_internal.source_access(i.id,'EXPORT');
 claim:=case when e.transaction_verified then 'VERIFIED_TRANSACTION' else 'ASSESSMENT_ONLY' end;
 media_key:='evidence/'||e.id::text||'/'||i.id::text||'.webp';
 -- Validate and lock every target before enqueue; whole batch succeeds or rolls back.
 for t in select value from jsonb_array_elements(p_input->'targets') loop
  sid:=t->>'site_id'; path:=t->>'page_path';
  if jsonb_typeof(t)<>'object' or coalesce(sid,'') !~ '^[a-z0-9_-]{2,24}$'
     or path is null or length(path)>2048 or left(path,1)<>'/' or left(path,2)='//'
     or path ~ '[[:space:]?#<>]' or strpos(path,chr(92))>0 or (sid||':'||path)=any(target_keys) then
   raise exception 'PUBLISHER_INPUT_INVALID' using errcode='22023'; end if;
  target_keys:=array_append(target_keys,sid||':'||path);
  perform 1 from public.commerce_evidence_page_source_mappings m
    join public.commerce_seo_sites s on s.id=m.site_id
    join public.commerce_seo_portfolio_projects p on p.site_id=m.site_id
    join public.profiles reviewer on reviewer.id=m.reviewed_by
   where m.site_id=sid and m.page_path=path and m.enabled and m.reviewed_at is not null
     and m.reviewed_at<=now() and reviewer.active and reviewer.role='owner'
     and s.enabled and p.mapping_status='VERIFIED' and p.central_deploy_allowed=false
     and p.production_repo is not null and p.production_branch is not null
   for share of m,s,p,reviewer;
  if not found then raise exception 'PUBLISHER_REVIEW_REQUIRED' using errcode='22023'; end if;
 end loop;
 for t in select value from jsonb_array_elements(p_input->'targets') loop
  sid:=t->>'site_id'; path:=t->>'page_path';
  insert into public.commerce_evidence_publication_requests
   (evidence_id,image_id,site_id,page_path,private_media_key,claim_kind,requested_by,status)
  values(e.id,i.id,sid,path,media_key,claim,actor,'PENDING_SOURCE_PR')
  on conflict(evidence_id,image_id,site_id,page_path) do nothing;
  select * into q from public.commerce_evidence_publication_requests
   where evidence_id=e.id and image_id=i.id and site_id=sid and page_path=path;
  if q.id is null or q.status='CANCELLED' or q.claim_kind<>claim or q.private_media_key<>media_key then
   raise exception 'PUBLISHER_REVIEW_REQUIRED' using errcode='22023'; end if;
  receipts:=receipts||jsonb_build_array(jsonb_build_object('id',q.id,'site_id',q.site_id,'page_path',q.page_path,'status',q.status));
 end loop;
 return jsonb_build_object('claim_kind',claim,'requests',receipts);
end $rpc$;
create function public.evidence_publisher_queue(p_action text,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $wrapper$
 select evidence_internal.publisher_queue(p_action,p_input)
$wrapper$;
revoke all on function evidence_internal.publisher_queue(text,jsonb),public.evidence_publisher_queue(text,jsonb) from public,anon,service_role;
grant execute on function evidence_internal.publisher_queue(text,jsonb),public.evidence_publisher_queue(text,jsonb) to authenticated;

do $postflight$
begin
 if (select count(*) from evidence_internal.policy where id and not publisher_queue_enabled and not cleanup_enabled)<>1
 or exists(select 1 from public.commerce_evidence_publication_requests)
 or exists(select 1 from public.commerce_evidence_page_source_mappings where enabled)
 or exists(select 1 from evidence_internal.operations)
 or exists(select 1 from evidence_internal.media)
 or exists(select 1 from pg_proc p where p.oid in ('public.evidence_publisher_queue(text,jsonb)'::regprocedure,'evidence_internal.publisher_queue(text,jsonb)'::regprocedure) and
 (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE')))
 or (select prosecdef from pg_proc where oid='public.evidence_publisher_queue(text,jsonb)'::regprocedure)
 or not (select prosecdef from pg_proc where oid='evidence_internal.publisher_queue(text,jsonb)'::regprocedure)
 or has_column_privilege('authenticated','evidence_internal.policy','publisher_queue_enabled','UPDATE')
 then raise exception 'P7_DARK_POSTFLIGHT_FAILED';end if;
end $postflight$;
