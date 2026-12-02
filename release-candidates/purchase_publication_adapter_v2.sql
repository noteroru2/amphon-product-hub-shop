-- V2 RELEASE CANDIDATE ONLY. Do not apply to production or expose a route.
-- Requires purchase_publication_reviews_v2.sql. No API grants or storage writes.
-- A future reviewed server bridge must establish verified owner JWT context;
-- never set auth claims from request data or run this with a client credential.
create function evidence_internal.load_purchase_v2_snapshot(p_review uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare out_json jsonb;
begin
 if auth.uid() is null or not evidence_internal.live_session() then raise exception 'V2_ACCESS_DENIED' using errcode='42501'; end if;
 select jsonb_build_object(
  'evidence',jsonb_build_object('id',e.id,'kind',e.kind,'status',e.status,'permission_confirmed',e.permission_confirmed,'privacy_reviewed',e.privacy_reviewed,'transaction_verified',e.transaction_verified,'approved_at',e.approved_at,'transaction_verified_at',e.transaction_verified_at,'transaction_verified_by',e.transaction_verified_by,'updated_at',e.updated_at,'occurred_on',e.occurred_on,'quantity',e.quantity,'transaction_amount',e.transaction_amount,'deal_code',e.deal_code,'verification_reference',e.verification_reference,'category',e.category,'brand',e.brand,'model',e.model),
  'image',jsonb_build_object('id',i.id,'evidence_id',i.evidence_id,'storage_path',i.storage_path,'approved_for_public',i.approved_for_public),
  'review',to_jsonb(r)||jsonb_build_object('revoked',r.revoked_at is not null),
  'owner',jsonb_build_object('id',u.id,'role',u.role,'active',u.active),
  'stage',jsonb_build_object('id',o.id,'kind',o.kind,'state',o.state,'digest',o.digest,'consent_at',o.consent_at,'key',o.key,'request_id',o.request_id),
  'targets',jsonb_build_array(jsonb_build_object('site_id',m.site_id,'page_path',m.page_path,'enabled',m.enabled,'mapping_status',p.mapping_status,'central_deploy_allowed',p.central_deploy_allowed,'reviewed_at',m.reviewed_at,'expected_base_sha',m.expected_base_sha,'source_path',m.source_path,'mapping_reviewer',m.reviewed_by)),
  'receipt',jsonb_build_object('id',q.id,'status',q.status,'claim_kind',q.claim_kind),
  'media',jsonb_build_object('sha256',b.sha256,'etag',b.etag,'written_at',b.written_at,'consent_at',b.consent_at)
 ) into out_json
 from evidence_internal.purchase_publication_reviews_v2 r
 join public.trade_evidence e on e.id=r.evidence_id
 join public.trade_evidence_images i on i.id=r.image_id and i.evidence_id=e.id
 join public.profiles u on u.id=r.reviewed_by
 join evidence_internal.operations o on o.id=r.stage_operation_id
 join public.commerce_evidence_publication_requests q on q.id=o.request_id and q.evidence_id=e.id and q.image_id=i.id and q.private_media_key=o.key
 join evidence_internal.media b on b.key=o.key
 join public.commerce_evidence_page_source_mappings m on m.site_id=q.site_id and m.page_path=q.page_path
 join public.commerce_seo_sites site on site.id=m.site_id
 join public.commerce_seo_portfolio_projects p on p.site_id=m.site_id
 join public.profiles mr on mr.id=m.reviewed_by
 where r.id=p_review and r.revoked_at is null and u.id=auth.uid() and u.active and u.role='owner'
 and e.kind='purchase' and e.status='APPROVED' and e.category='notebook'
 and e.transaction_verified and e.transaction_verified_by=u.id and e.transaction_amount>0
 and length(trim(e.deal_code))>=3 and length(trim(e.verification_reference))>=4
 and e.permission_confirmed and e.privacy_reviewed and e.updated_at=r.evidence_updated_at
 and r.reviewed_at>=greatest(e.updated_at,e.transaction_verified_at,e.approved_at) and r.reviewed_at<=now()
 and r.goods_received and r.payment_confirmed and r.not_voided and r.visual_privacy_review
 and i.approved_for_public and i.storage_path=r.image_storage_path
 and r.source_category=e.category and r.source_brand is not distinct from e.brand and r.source_model is not distinct from e.model
 and o.kind='STAGE' and o.state='DONE' and o.digest=r.derivative_sha256 and o.consent_at=e.approved_at
 and o.key='evidence/'||e.id::text||'/'||i.id::text||'.webp'
 and q.claim_kind='VERIFIED_TRANSACTION' and q.status in ('PENDING_SOURCE_PR','DRAFT_PR_OPEN','RELEASED')
 and b.sha256=o.digest and b.consent_at=e.approved_at and not b.tombstone and b.busy is null and b.terminal_at is null and b.etag is not null
 and m.site_id='amphon' and m.page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84')
 and m.enabled and m.reviewed_at is not null and m.reviewed_at<=now() and mr.active and mr.role='owner'
 and m.expected_base_sha ~ '^[a-f0-9]{40}$' and site.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-unified-astro7-20261118';
 if out_json is null then raise exception 'V2_REVIEW_NOT_READY' using errcode='22023'; end if;
 return out_json;
end; $$;
revoke all on function evidence_internal.load_purchase_v2_snapshot(uuid) from public,anon,authenticated,service_role;
-- Deliberately no public RPC or direct grants. Owner-authorized bridge and actual
-- derivative review writer remain independent release gates.
