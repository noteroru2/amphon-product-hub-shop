-- Candidate only: exact one-page review; does not enable the queue or publish.
create function evidence_internal.review_publisher_mapping(p_expected_sha text) returns jsonb
language plpgsql security definer set search_path='' as $review$
declare actor uuid:=auth.uid(); m public.commerce_evidence_page_source_mappings;
begin
 if actor is null or not evidence_internal.live_session() then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 perform 1 from auth.sessions where user_id=actor and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>now()) for share;
 if not found then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 perform 1 from public.profiles where id=actor and active and role='owner' for share;
 if not found then raise exception 'MAPPING_FORBIDDEN' using errcode='42501';end if;
 if p_expected_sha is distinct from '58a9627fa2446e56bb3ec6df4377ce300454f42c' then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 perform 1 from evidence_internal.policy where id and not publisher_queue_enabled for share;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 perform 1 from public.commerce_seo_sites s join public.commerce_seo_portfolio_projects p on p.site_id=s.id
 where s.id='amphon' and s.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-production' for share of s,p;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 if (select count(*) from public.commerce_evidence_page_source_mappings where site_id='amphon' and page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84'))<>1 then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 select * into m from public.commerce_evidence_page_source_mappings where site_id='amphon' and page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84') for update;
 if m.site_id is null or m.expected_base_sha is distinct from p_expected_sha or m.source_path is distinct from 'src/content/services/รับซื้อโน๊ตบุ๊ค.md' or m.insert_before is distinct from '## ส่งรูปเช็กราคาโน๊ตบุ๊คก่อนตัดสินใจ' then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 if m.enabled then
  if m.page_path='/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84' and m.reviewed_by=actor and m.reviewed_at is not null then
   return jsonb_build_object('status','MAPPING_APPROVED','queue_enabled',false);
  end if;
  raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';
 end if;
 if m.reviewed_by is not null or m.reviewed_at is not null then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 update public.commerce_evidence_page_source_mappings set page_path='/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84',enabled=true,reviewed_by=actor,reviewed_at=now() where site_id=m.site_id and page_path=m.page_path and not enabled;
 if not found then raise exception 'MAPPING_REVIEW_REQUIRED' using errcode='22023';end if;
 return jsonb_build_object('status','MAPPING_APPROVED','queue_enabled',false);
end $review$;
create function public.evidence_publisher_review_mapping(p_expected_sha text) returns jsonb language sql security invoker set search_path='' as $wrapper$
 select evidence_internal.review_publisher_mapping(p_expected_sha)
$wrapper$;
revoke all on function evidence_internal.review_publisher_mapping(text),public.evidence_publisher_review_mapping(text) from public,anon,service_role;
grant execute on function evidence_internal.review_publisher_mapping(text),public.evidence_publisher_review_mapping(text) to authenticated;
