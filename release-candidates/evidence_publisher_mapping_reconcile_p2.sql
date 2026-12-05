-- SOURCE-ONLY DRAFT. Generated with Supabase CLI as 20261205015108; deliberately
-- parked outside supabase/migrations. Never apply automatically or from CI.
-- Production verification record: a8f2ecdc-3887-4363-b8b5-c60c21190748.
-- Installing this candidate never approves a mapping or opens the queue.
begin;
-- Ledger guard, not a live Cloudflare API check. Deployment ingestion must be
-- current before a future authorized installation/review; an unlogged provider
-- change cannot be discovered by SQL. Serialize ledger writes through commit.
create function evidence_internal.assert_p2_production_verified() returns void
language plpgsql security invoker set search_path='' as $production$
declare v public.commerce_seo_portfolio_release_events;
begin
 lock table public.commerce_seo_portfolio_release_events in share mode;
 if not (select relrowsecurity from pg_class where oid='public.commerce_seo_portfolio_release_events'::regclass)
 or has_table_privilege('anon','public.commerce_seo_portfolio_release_events','INSERT,UPDATE,DELETE,TRUNCATE')
 or has_table_privilege('authenticated','public.commerce_seo_portfolio_release_events','INSERT,UPDATE,DELETE,TRUNCATE')
 then raise exception 'P2_PRODUCTION_LEDGER_SECURITY_DRIFT' using errcode='42501';end if;
 select * into v from public.commerce_seo_portfolio_release_events
 where id='a8f2ecdc-3887-4363-b8b5-c60c21190748' for share;
 if v.id is null or v.site_id is distinct from 'amphon'
 or v.repository is distinct from 'noteroru2/amphon.co.th'
 or v.commit_sha is distinct from 'e570dbe08c04131c251ff0ab5841540fc2dc4ff8'
 or v.environment is distinct from 'PRODUCTION' or v.provider is distinct from 'CLOUDFLARE'
 or v.event_kind is distinct from 'PRODUCTION_VERIFIED' or v.qa_status is distinct from 'PASSED'
 or v.external_event_id is distinct from 'dc9028eb-faec-47eb-a2b2-8c0ff234a8d0'
 or v.event_at is null or v.received_at is null or v.event_at>now() or v.received_at>now()
 or (v.evidence @> '{"github_ref":"release/cloudflare-unified-astro7-20261118","github_ref_verified":true,"github_sha_verified":true,"hosting_commit_sha":"e570dbe08c04131c251ff0ab5841540fc2dc4ff8","hosting_commit_verified":true,"provider_deployment_verified":true,"live_response_verified":true,"receipt_checksum_verified":true,"html_artifact_identity_verified":true,"production_verification_pending":false,"worker_script":"amphon-co-th-production","worker_version":"83fe0b53-828b-410f-8f74-e9e09ec85387","observed_traffic_percent":100,"rollback_executed":false,"parent_deployment_ledger_id":"3d6ed7cb-3ab2-401b-9c41-394c13e8896a"}'::jsonb) is not true
 or nullif(v.evidence->>'live_verified_at','')::timestamptz is null
 or (v.evidence->>'live_verified_at')::timestamptz<v.event_at
 or (v.evidence->>'live_verified_at')::timestamptz>now()
 then raise exception 'P2_PRODUCTION_VERIFICATION_REQUIRED' using errcode='22023';end if;
 perform 1 from public.commerce_seo_portfolio_release_events d
 where d.id='3d6ed7cb-3ab2-401b-9c41-394c13e8896a' and d.site_id=v.site_id
 and d.repository=v.repository and d.commit_sha=v.commit_sha and d.environment='PRODUCTION'
 and d.provider=v.provider and d.event_kind='DEPLOY_SUCCEEDED' and d.external_event_id=v.external_event_id
 and d.qa_status in ('NOT_VERIFIED','PASSED')
 and d.event_at=v.event_at and d.received_at<=v.received_at
 and d.evidence->>'github_ref'='release/cloudflare-unified-astro7-20261118' for share;
 if not found then raise exception 'P2_PRODUCTION_VERIFICATION_REQUIRED' using errcode='22023';end if;
 -- Include wrong-repository/provider observations for this site: do not hide drift
 -- by filtering it out. Same-time ambiguity and late arrivals also require review.
 if exists(select 1 from public.commerce_seo_portfolio_release_events n
 where n.site_id='amphon' and n.environment='PRODUCTION'
 and n.id not in (v.id,'3d6ed7cb-3ab2-401b-9c41-394c13e8896a'::uuid)
 and (n.event_at>=v.event_at or n.received_at>=v.received_at))
 then raise exception 'P2_NEWER_OR_AMBIGUOUS_PRODUCTION_EVENT' using errcode='22023';end if;
 perform 1 from public.commerce_seo_portfolio_projects p where p.site_id='amphon'
 and p.production_repo=v.repository and p.production_branch='release/cloudflare-unified-astro7-20261118'
 and p.mapping_status='VERIFIED' and not p.central_deploy_allowed for update;
 if not found then raise exception 'P2_PRODUCTION_VERIFICATION_REQUIRED' using errcode='22023';end if;
end $production$;
revoke all on function evidence_internal.assert_p2_production_verified() from public,anon,authenticated,service_role;
select evidence_internal.assert_p2_production_verified();
create temporary table p2_security_before on commit drop as
select 'function:'||p.oid::regprocedure::text as object_name,
 jsonb_build_object('acl',p.proacl,'owner',p.proowner,'definer',p.prosecdef,'config',p.proconfig) as security
from pg_proc p where p.oid in ('evidence_internal.review_publisher_mapping(text)'::regprocedure,'public.evidence_publisher_review_mapping(text)'::regprocedure)
union all
select 'table:'||c.oid::regclass::text,jsonb_build_object('acl',c.relacl,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity)
from pg_class c where c.oid in ('public.commerce_evidence_page_source_mappings'::regclass,'evidence_internal.policy'::regclass);
do $guard$
begin
 perform 1 from evidence_internal.policy where id and not publisher_queue_enabled and not cleanup_enabled for update;
 if not found then raise exception 'P2_POLICY_DRIFT';end if;
 if (select count(*) from public.commerce_evidence_page_source_mappings where site_id='amphon')<>1 or
 not exists(select 1 from public.commerce_evidence_page_source_mappings where site_id='amphon' and not enabled
 and expected_base_sha='1df9f78a50a92e032fb0e6a675759e980c015266' and reviewed_by is not null and reviewed_at is not null
 and source_path='src/content/services/รับซื้อโน๊ตบุ๊ค.md' and insert_before='## ส่งรูปเช็กราคาโน๊ตบุ๊คก่อนตัดสินใจ') then raise exception 'P2_MAPPING_DRIFT';end if;
 if exists(select 1 from pg_proc p where p.oid in ('evidence_internal.review_publisher_mapping(text)'::regprocedure,'public.evidence_publisher_review_mapping(text)'::regprocedure)
 and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE'))) then raise exception 'P2_ACL_DRIFT';end if;
 if not (select relrowsecurity from pg_class where oid='public.commerce_evidence_page_source_mappings'::regclass)
 or not (select relrowsecurity from pg_class where oid='evidence_internal.policy'::regclass) then raise exception 'P2_RLS_DRIFT';end if;
 if position('1df9f78a50a92e032fb0e6a675759e980c015266' in pg_get_functiondef('evidence_internal.review_publisher_mapping(text)'::regprocedure))=0 then raise exception 'P2_RPC_DRIFT';end if;
end $guard$;
-- Append-only through the reviewed RPC; no client or service-role table grants.
create table evidence_internal.mapping_review_history_p2 (
 id uuid primary key default gen_random_uuid(),
 site_id text not null, page_path text not null,
 previous_mapping jsonb not null,
 new_expected_base_sha text not null check(new_expected_base_sha='e570dbe08c04131c251ff0ab5841540fc2dc4ff8'),
 reviewed_by uuid not null, reviewed_at timestamptz not null default now(),
 production_verification_record uuid not null default 'a8f2ecdc-3887-4363-b8b5-c60c21190748'
);
alter table evidence_internal.mapping_review_history_p2 enable row level security;
revoke all on evidence_internal.mapping_review_history_p2 from public,anon,authenticated,service_role;

create or replace function evidence_internal.review_publisher_mapping(p_expected_sha text) returns jsonb
language plpgsql security definer set search_path='' as $review$
declare actor uuid:=auth.uid(); m public.commerce_evidence_page_source_mappings;
begin
 if actor is null or not evidence_internal.live_session() then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 perform 1 from auth.sessions where user_id=actor and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>now()) for share;
 if not found then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 perform 1 from public.profiles where id=actor and active and role='owner' for share;
 if not found then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 if p_expected_sha is distinct from 'e570dbe08c04131c251ff0ab5841540fc2dc4ff8' then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 perform 1 from evidence_internal.policy where id and not publisher_queue_enabled and not cleanup_enabled for share;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 perform evidence_internal.assert_p2_production_verified();
 perform 1 from public.commerce_seo_sites s join public.commerce_seo_portfolio_projects p on p.site_id=s.id
 where s.id='amphon' and s.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-unified-astro7-20261118' for share of s for update of p;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 if (select count(*) from public.commerce_evidence_page_source_mappings where site_id='amphon' and page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84'))<>1 then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 select * into m from public.commerce_evidence_page_source_mappings where site_id='amphon' and page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84') for update;
 if m.site_id is null or m.source_path is distinct from 'src/content/services/รับซื้อโน๊ตบุ๊ค.md' or m.insert_before is distinct from '## ส่งรูปเช็กราคาโน๊ตบุ๊คก่อนตัดสินใจ' or m.reviewed_by is distinct from actor or m.reviewed_at is null then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 if m.enabled then
  if m.expected_base_sha=p_expected_sha and exists(select 1 from evidence_internal.mapping_review_history_p2 h where h.site_id=m.site_id and h.page_path=m.page_path and h.new_expected_base_sha=p_expected_sha and h.reviewed_by=actor and h.reviewed_at=m.reviewed_at and h.previous_mapping->>'expected_base_sha'='1df9f78a50a92e032fb0e6a675759e980c015266') then return jsonb_build_object('status','MAPPING_APPROVED','queue_enabled',false);end if;
  raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';
 end if;
 if m.expected_base_sha is distinct from '1df9f78a50a92e032fb0e6a675759e980c015266' then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 insert into evidence_internal.mapping_review_history_p2(site_id,page_path,previous_mapping,new_expected_base_sha,reviewed_by)
 values(m.site_id,m.page_path,to_jsonb(m),p_expected_sha,actor);
 update public.commerce_evidence_page_source_mappings set expected_base_sha=p_expected_sha,enabled=true,reviewed_at=now()
 where site_id=m.site_id and page_path=m.page_path and not enabled and expected_base_sha=m.expected_base_sha and reviewed_by=actor and reviewed_at=m.reviewed_at;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 -- reviewed_by is deliberately unchanged. Queue, V2 snapshots, requests and ledger are untouched.
 return jsonb_build_object('status','MAPPING_APPROVED','queue_enabled',false);
end $review$;
-- CREATE OR REPLACE preserves existing owner/ACL; wrapper is not replaced.
do $post$
begin
 if exists(select 1 from p2_security_before b join pg_proc p on 'function:'||p.oid::regprocedure::text=b.object_name
 where b.security is distinct from jsonb_build_object('acl',p.proacl,'owner',p.proowner,'definer',p.prosecdef,'config',p.proconfig))
 or exists(select 1 from p2_security_before b join pg_class c on 'table:'||c.oid::regclass::text=b.object_name
 where b.security is distinct from jsonb_build_object('acl',c.relacl,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity)) then raise exception 'P2_SECURITY_CHANGED';end if;
 if exists(select 1 from evidence_internal.policy where publisher_queue_enabled or cleanup_enabled) or exists(select 1 from public.commerce_evidence_page_source_mappings where site_id='amphon' and enabled) then raise exception 'P2_NOT_DARK';end if;
end $post$;
commit;
