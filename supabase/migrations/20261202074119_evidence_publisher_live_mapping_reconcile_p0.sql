-- Production-applied migration receipt. Exact guarded SQL from Supabase migration history.
-- Production-state-specific; do not apply to a fresh lab. Synthetic QA uses release-candidates SQL.
-- P0 reviewed production precondition; abort rather than mutate stale state.
do $guard$
begin
 perform 1 from evidence_internal.policy where id and not publisher_queue_enabled and not cleanup_enabled for update;
 if not found then raise exception 'P0_POLICY_DRIFT'; end if;
 perform 1 from public.commerce_seo_portfolio_projects where site_id='amphon' and production_repo='noteroru2/amphon.co.th' and production_branch='release/cloudflare-unified-astro7-20261118' and mapping_status='VERIFIED' and not central_deploy_allowed for update;
 if not found then raise exception 'P0_REGISTRY_DRIFT'; end if;
 perform 1 from public.commerce_evidence_page_source_mappings where site_id='amphon' and expected_base_sha='58a9627fa2446e56bb3ec6df4377ce300454f42c' and not enabled and reviewed_by is not null and reviewed_at is not null for update;
 if not found then raise exception 'P0_MAPPING_DRIFT'; end if;
 if (select count(*) from public.commerce_evidence_publication_requests)<>1 or not exists(select 1 from public.commerce_evidence_publication_requests where id='7c62c1fd-0bc5-405d-989f-d886dca4efe7' and status='DRAFT_PR_OPEN' and draft_pr_number=85 and draft_commit_sha='408ef556354263dc734141731eef83dcf4223245') then raise exception 'P0_RECEIPT_DRIFT'; end if;
 if (select count(*) from evidence_internal.operations)<>2 or exists(select 1 from evidence_internal.operations where state<>'DONE') then raise exception 'P0_OPERATIONS_DRIFT'; end if;
 if position('58a9627fa2446e56bb3ec6df4377ce300454f42c' in pg_get_functiondef('evidence_internal.review_publisher_mapping(text)'::regprocedure))=0 or position('ee6a8d6304d4cd06674236858924bcf5825e0b26' in pg_get_functiondef('evidence_internal.review_publisher_mapping(text)'::regprocedure))<>0 then raise exception 'P0_FUNCTION_DRIFT'; end if;
end $guard$;
-- DRAFT candidate only; replace existing internal implementation after review. Do not apply from CI.
-- Preserve public wrapper and existing ACLs. Queue gate must be dark.
create or replace function evidence_internal.review_publisher_mapping(p_expected_sha text) returns jsonb
language plpgsql security definer set search_path='' as $review$
declare actor uuid:=auth.uid(); m public.commerce_evidence_page_source_mappings;
begin
 if actor is null or not evidence_internal.live_session() then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 perform 1 from auth.sessions where user_id=actor and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>now()) for share;
 if not found then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 perform 1 from public.profiles where id=actor and active and role='owner' for share;
 if not found then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 if p_expected_sha is distinct from 'ee6a8d6304d4cd06674236858924bcf5825e0b26' then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 perform 1 from evidence_internal.policy where id and not publisher_queue_enabled for share;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 perform 1 from public.commerce_seo_sites s join public.commerce_seo_portfolio_projects p on p.site_id=s.id
 where s.id='amphon' and s.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-unified-astro7-20261118' for share of s for update of p;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 if (select count(*) from public.commerce_evidence_page_source_mappings where site_id='amphon' and page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84'))<>1 then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 select * into m from public.commerce_evidence_page_source_mappings where site_id='amphon' and page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84') for update;
 if m.site_id is null or (m.expected_base_sha is distinct from p_expected_sha and m.expected_base_sha is distinct from '58a9627fa2446e56bb3ec6df4377ce300454f42c') or m.source_path is distinct from 'src/content/services/รับซื้อโน๊ตบุ๊ค.md' or m.insert_before is distinct from '## ส่งรูปเช็กราคาโน๊ตบุ๊คก่อนตัดสินใจ' then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 if m.enabled then
  if m.page_path='/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84' and m.expected_base_sha=p_expected_sha and m.reviewed_by=actor and m.reviewed_at is not null then
   return jsonb_build_object('status','MAPPING_APPROVED','queue_enabled',false);
  end if;
  raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';
 end if;
 if m.expected_base_sha is distinct from '58a9627fa2446e56bb3ec6df4377ce300454f42c' or m.reviewed_by is distinct from actor or m.reviewed_at is null then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 -- Keep original SHA/time in registry evidence. Reviewer is unchanged; no user ID emitted.
 update public.commerce_seo_portfolio_projects set mapping_evidence=concat_ws(E'\n',nullif(mapping_evidence,''),'P0 historical mapping review: SHA 58a9627fa2446e56bb3ec6df4377ce300454f42c; reviewed_at='||m.reviewed_at::text||'; same authenticated owner'),updated_at=now() where site_id='amphon' and production_repo='noteroru2/amphon.co.th' and production_branch='release/cloudflare-unified-astro7-20261118' and not central_deploy_allowed;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 update public.commerce_evidence_page_source_mappings set page_path='/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84',expected_base_sha=p_expected_sha,enabled=true,reviewed_by=actor,reviewed_at=now() where site_id=m.site_id and page_path=m.page_path and not enabled;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 return jsonb_build_object('status','MAPPING_APPROVED','queue_enabled',false);
end $review$;
revoke all on function evidence_internal.review_publisher_mapping(text) from public,anon,service_role;
grant execute on function evidence_internal.review_publisher_mapping(text) to authenticated;
