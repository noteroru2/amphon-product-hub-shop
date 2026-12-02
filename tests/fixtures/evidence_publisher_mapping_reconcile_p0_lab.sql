\set ON_ERROR_STOP on
\ir evidence_publisher_mapping_review_lab.sql
alter table public.commerce_seo_portfolio_projects add column mapping_evidence text,add column updated_at timestamptz;
update public.commerce_seo_portfolio_projects set production_branch='release/cloudflare-unified-astro7-20261118',mapping_evidence='P0 provenance fixture' where site_id='amphon';
update public.commerce_evidence_page_source_mappings set enabled=false,reviewed_by='11111111-1111-4111-8111-111111111111',reviewed_at='2020-01-01T00:00:00Z' where site_id='amphon' and expected_base_sha='58a9627fa2446e56bb3ec6df4377ce300454f42c';
\ir ../../release-candidates/evidence_publisher_mapping_reconcile_p0.sql
do $$begin
 if has_function_privilege('anon','public.evidence_publisher_review_mapping(text)','EXECUTE') or has_function_privilege('service_role','public.evidence_publisher_review_mapping(text)','EXECUTE') or not has_function_privilege('authenticated','public.evidence_publisher_review_mapping(text)','EXECUTE') or has_function_privilege('anon','evidence_internal.review_publisher_mapping(text)','EXECUTE') or has_function_privilege('service_role','evidence_internal.review_publisher_mapping(text)','EXECUTE') then raise exception 'P0_ACL';end if;
end$$;
begin;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","session_id":"44444444-4444-4444-8444-444444444444"}',true);
do $$begin
 begin perform public.evidence_publisher_review_mapping('ee6a8d6304d4cd06674236858924bcf5825e0b26');raise exception 'ADMIN_ALLOWED';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"55555555-5555-4555-8555-555555555555"}',true);
 begin perform public.evidence_publisher_review_mapping('ee6a8d6304d4cd06674236858924bcf5825e0b26');raise exception 'STALE_SESSION_ALLOWED';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"33333333-3333-4333-8333-333333333333"}',true);
 begin perform public.evidence_publisher_review_mapping('58a9627fa2446e56bb3ec6df4377ce300454f42c');raise exception 'OLD_SHA_ALLOWED';exception when invalid_parameter_value then null;end;
end$$;
reset role;
update evidence_internal.policy set publisher_queue_enabled=true where id;
set local role authenticated;
do $$begin
 begin perform public.evidence_publisher_review_mapping('ee6a8d6304d4cd06674236858924bcf5825e0b26');raise exception 'LIVE_QUEUE_ALLOWED';exception when invalid_parameter_value then null;end;
end$$;
reset role;
update evidence_internal.policy set publisher_queue_enabled=false where id;
set local role authenticated;
do $$begin
 if public.evidence_publisher_review_mapping('ee6a8d6304d4cd06674236858924bcf5825e0b26') is distinct from '{"status":"MAPPING_APPROVED","queue_enabled":false}'::jsonb then raise exception 'P0_REVIEW_FAILED';end if;
 if public.evidence_publisher_review_mapping('ee6a8d6304d4cd06674236858924bcf5825e0b26') is distinct from '{"status":"MAPPING_APPROVED","queue_enabled":false}'::jsonb then raise exception 'P0_RETRY_FAILED';end if;
end$$;
reset role;
do $$begin
 if not exists(select 1 from public.commerce_evidence_page_source_mappings where site_id='amphon' and enabled and expected_base_sha='ee6a8d6304d4cd06674236858924bcf5825e0b26' and reviewed_by='11111111-1111-4111-8111-111111111111' and reviewed_at>'2020-01-01T00:00:00Z') or not exists(select 1 from public.commerce_seo_portfolio_projects where site_id='amphon' and mapping_evidence like '%P0 historical mapping review: SHA 58a9627fa2446e56bb3ec6df4377ce300454f42c%') or exists(select 1 from evidence_internal.policy where publisher_queue_enabled) or exists(select 1 from public.commerce_evidence_publication_requests) then raise exception 'P0_POSTFLIGHT';end if;
end$$;
rollback;
select 'P0 MAPPING RE-REVIEW LAB PASS' as result;
