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

