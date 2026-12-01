-- Production cutover: owner authorized; P6 owner probe and normal image read/download PASS.
-- Guard the exact legacy policy baseline. No customer-row mutation.
do $preflight$
begin
 if (select max(version) from supabase_migrations.schema_migrations) <> '20261201102317'
 or (select count(*) from pg_policies where schemaname='storage' and tablename='objects') <> 3
 or (select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('evidence_storage_admin_delete','evidence_storage_admin_insert','evidence_storage_admin_read') and permissive='PERMISSIVE' and roles=array['authenticated']::name[]) <> 3
 or (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='evidence_internal' and p.proname in ('source_read_allowed','source_operator','source_list_allowed')) <> 0
 or not exists(select 1 from storage.buckets where id='trade-evidence-private' and not public)
 or (select count(*) from storage.migrations) <> 82
 or not (select relrowsecurity from pg_class where oid='storage.objects'::regclass)
 or to_regprocedure('storage.allow_only_operation(text)') is null
 or to_regprocedure('storage.allow_any_operation(text[])') is null
 or to_regprocedure('evidence_internal.live_session()') is null
 or not has_schema_privilege('authenticated','evidence_internal','USAGE')
 or not has_function_privilege('authenticated','public.evidence_private_access(uuid,text)','EXECUTE')
 or has_function_privilege('anon','public.evidence_private_access(uuid,text)','EXECUTE')
 then raise exception 'EVIDENCE_STORAGE_RELEASE_BASELINE_DRIFT'; end if;
end $preflight$;
-- CANDIDATE ONLY - NOT AN APPLIED SUPABASE MIGRATION.
-- Source: QA migration subset (reference only). DO NOT APPLY without a fresh backup,
-- a signed-in owner private-media cutover, old-session tests and a signed URL revocation plan.
-- Existing broad Storage SELECT permissions remain until coordinated owner cutover.
-- Depends on evidence_internal.live_session() deployed in the RPC-only migration.

create function evidence_internal.source_read_allowed(p_path text) returns boolean
language sql security definer set search_path='' as $$
 select exists(select 1 from public.profiles u,public.trade_evidence e join public.trade_evidence_images i on i.evidence_id=e.id
  where u.id=auth.uid() and u.active and u.role in ('owner','admin') and i.storage_path=p_path and i.storage_path like e.id::text||'/%'
   and e.permission_confirmed and e.status<>'ARCHIVED' and evidence_internal.live_session())
$$;
create function evidence_internal.source_operator() returns boolean language sql security definer set search_path='' as $$
 select exists(select 1 from public.profiles where id=auth.uid() and active and role in ('owner','admin')) and evidence_internal.live_session()
$$;
revoke all on function evidence_internal.source_access(uuid,text), evidence_internal.source_read_allowed(text), evidence_internal.source_operator() from public,anon,service_role;
grant execute on function evidence_internal.source_access(uuid,text), evidence_internal.source_read_allowed(text), evidence_internal.source_operator() to authenticated;
revoke all on function public.evidence_private_access(uuid,text) from public,anon,service_role;
grant execute on function public.evidence_private_access(uuid,text) to authenticated;
create function evidence_internal.source_list_allowed(p_path text) returns boolean
language sql security definer set search_path='' as $$
 select evidence_internal.source_operator() and exists(select 1 from public.trade_evidence e where p_path like e.id::text||'/%')
$$;
revoke all on function evidence_internal.source_list_allowed(text) from public,anon,service_role;
grant execute on function evidence_internal.source_list_allowed(text) to authenticated;
-- Prevent legacy permissive policies from allowing new signed URLs or downloads
-- after consent withdrawal. Preserve separately authorized erasure operations.
create policy evidence_source_private_boundary on storage.objects as restrictive for select to authenticated
using(bucket_id<>'trade-evidence-private' or
 (storage.allow_only_operation('object.list') and evidence_internal.source_list_allowed(name)) or
 (storage.allow_any_operation(array['object.delete','object.delete_many']) and evidence_internal.source_operator()) or
 (storage.allow_only_operation('object.get_authenticated') and evidence_internal.source_read_allowed(name)));
create policy evidence_source_private_read on storage.objects for select to authenticated
using(bucket_id='trade-evidence-private' and
 ((storage.allow_only_operation('object.list') and evidence_internal.source_list_allowed(name)) or
 (storage.allow_any_operation(array['object.delete','object.delete_many']) and evidence_internal.source_operator()) or
 (storage.allow_only_operation('object.get_authenticated') and evidence_internal.source_read_allowed(name))));
create policy evidence_source_anon_denial on storage.objects as restrictive for select to anon using(bucket_id<>'trade-evidence-private');

do $postflight$
begin
 if (select count(*) from pg_policies where schemaname='storage' and tablename='objects') <> 6
 or (select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('evidence_source_private_boundary','evidence_source_anon_denial') and permissive='RESTRICTIVE' and cmd='SELECT') <> 2
 or (select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname='evidence_source_private_read' and permissive='PERMISSIVE' and cmd='SELECT') <> 1
 or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='evidence_internal' and p.proname in ('source_read_allowed','source_operator','source_list_allowed') and (not p.prosecdef or has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE')))
 or not exists(select 1 from storage.buckets where id='trade-evidence-private' and not public)
 or (select count(*) from storage.migrations) <> 82
 then raise exception 'EVIDENCE_STORAGE_RELEASE_POSTFLIGHT_FAILED'; end if;
end $postflight$;
