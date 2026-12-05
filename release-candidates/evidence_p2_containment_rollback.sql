-- SOURCE-ONLY ROLLBACK CANDIDATE. No automatic execution.
-- Safe containment even AFTER new Owner reviews: retain all historical rows,
-- new reviews, private history, per-target index and Production verification guard.
begin;
create temporary table p2_rollback_acl on commit drop as
select p.proacl,p.proowner,p.prosecdef,p.proconfig from pg_proc p
where p.oid='evidence_internal.review_publisher_mapping(text)'::regprocedure;
update evidence_internal.policy set publisher_queue_enabled=false,cleanup_enabled=false where id;
update public.commerce_evidence_page_source_mappings set enabled=false where site_id='amphon';
create or replace function evidence_internal.review_publisher_mapping(p_expected_sha text) returns jsonb
language plpgsql security definer set search_path='' as $closed$
begin
 raise exception 'P2_CONTAINMENT_ACTIVE' using errcode='42501';
end $closed$;
do $post$
begin
 if exists(select 1 from p2_rollback_acl b cross join pg_proc p where p.oid='evidence_internal.review_publisher_mapping(text)'::regprocedure
 and (p.proacl,p.proowner,p.prosecdef,p.proconfig) is distinct from (b.proacl,b.proowner,b.prosecdef,b.proconfig)) then raise exception 'P2_ROLLBACK_ACL_CHANGED';end if;
 if exists(select 1 from evidence_internal.policy where publisher_queue_enabled or cleanup_enabled)
 or exists(select 1 from public.commerce_evidence_page_source_mappings where site_id='amphon' and enabled) then raise exception 'P2_ROLLBACK_NOT_DARK';end if;
end $post$;
commit;
