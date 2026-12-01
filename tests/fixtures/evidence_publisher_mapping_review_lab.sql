\set ON_ERROR_STOP on
\ir evidence_publisher_queue_rpc_lab.sql
alter table public.commerce_evidence_page_source_mappings add column source_path text,add column insert_before text,add column expected_base_sha text;
update public.commerce_seo_portfolio_projects set production_repo='noteroru2/amphon.co.th',production_branch='release/cloudflare-production' where site_id='amphon';
insert into public.commerce_evidence_page_source_mappings(site_id,page_path,enabled,source_path,insert_before,expected_base_sha) values('amphon','/บริการ/รับซื้อโน๊ตบุ๊ค',false,'src/content/services/รับซื้อโน๊ตบุ๊ค.md','## ส่งรูปเช็กราคาโน๊ตบุ๊คก่อนตัดสินใจ','58a9627fa2446e56bb3ec6df4377ce300454f42c');
\ir ../../release-candidates/evidence_publisher_mapping_review.sql
do $$begin
 if has_function_privilege('anon','public.evidence_publisher_review_mapping(text)','EXECUTE') or has_function_privilege('service_role','public.evidence_publisher_review_mapping(text)','EXECUTE') or not has_function_privilege('authenticated','public.evidence_publisher_review_mapping(text)','EXECUTE') then raise exception 'MAPPING_ACL';end if;
end$$;
begin;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","session_id":"44444444-4444-4444-8444-444444444444"}',true);
do $$begin
 begin perform public.evidence_publisher_review_mapping('58a9627fa2446e56bb3ec6df4377ce300454f42c');raise exception 'ADMIN_ALLOWED';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"55555555-5555-4555-8555-555555555555"}',true);
 begin perform public.evidence_publisher_review_mapping('58a9627fa2446e56bb3ec6df4377ce300454f42c');raise exception 'MISSING_SESSION_ALLOWED';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","session_id":"33333333-3333-4333-8333-333333333333"}',true);
 begin perform public.evidence_publisher_review_mapping('wrong');raise exception 'WRONG_SHA_ALLOWED';exception when invalid_parameter_value then null;end;
 if public.evidence_publisher_review_mapping('58a9627fa2446e56bb3ec6df4377ce300454f42c') is distinct from '{"status":"MAPPING_APPROVED","queue_enabled":false}'::jsonb then raise exception 'MAPPING_REVIEW_FAILED';end if;
 if public.evidence_publisher_review_mapping('58a9627fa2446e56bb3ec6df4377ce300454f42c') is distinct from '{"status":"MAPPING_APPROVED","queue_enabled":false}'::jsonb then raise exception 'MAPPING_RETRY_FAILED';end if;
end$$;
reset role;
do $$begin
 if not exists(select 1 from public.commerce_evidence_page_source_mappings where site_id='amphon' and page_path='/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84' and enabled and reviewed_by='11111111-1111-4111-8111-111111111111' and reviewed_at is not null) or exists(select 1 from evidence_internal.policy where publisher_queue_enabled) or exists(select 1 from public.commerce_evidence_publication_requests) then raise exception 'MAPPING_POSTFLIGHT_FAILED';end if;
end$$;
rollback;
select 'P7 OWNER MAPPING REVIEW LAB PASS' as result;
