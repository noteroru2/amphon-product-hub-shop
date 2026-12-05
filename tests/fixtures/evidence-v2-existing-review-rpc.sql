-- Existing review/stage/snapshot SQL definitions only; no real reviews.
CREATE OR REPLACE FUNCTION evidence_internal.load_purchase_v2_stage(p_evidence uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); s jsonb;
begin
 if actor is null or not evidence_internal.live_session() then raise exception 'V2_ACCESS_DENIED' using errcode='42501'; end if;
 perform 1 from auth.sessions where user_id=actor and id::text=auth.jwt()->>'session_id' and (not_after is null or not_after>now()) for share;
 if not found then raise exception 'V2_ACCESS_DENIED' using errcode='42501'; end if;
 select jsonb_build_object('evidence_id',e.id,'stage_id',o.id,'digest',o.digest,'target_sha',m.expected_base_sha,'key',o.key,'etag',b.etag,
 'revision',jsonb_build_array(e.updated_at,e.approved_at,e.transaction_verified_at,i.id,i.storage_path,q.id,q.status,m.site_id,m.page_path,m.reviewed_at,m.reviewed_by,m.source_path,b.written_at,b.consent_at))
 into strict s
 from evidence_internal.operations o
 join public.commerce_evidence_publication_requests q on q.id=o.request_id and q.private_media_key=o.key
 join public.trade_evidence e on e.id=q.evidence_id
 join public.trade_evidence_images i on i.id=q.image_id and i.evidence_id=e.id
 join public.profiles u on u.id=actor
 join evidence_internal.media b on b.key=o.key
 join public.commerce_evidence_page_source_mappings m on m.site_id=q.site_id and m.page_path=q.page_path
 join public.profiles mr on mr.id=m.reviewed_by
 join public.commerce_seo_sites site on site.id=m.site_id
 join public.commerce_seo_portfolio_projects p on p.site_id=m.site_id
 where e.id=p_evidence and o.kind='STAGE' and o.state='DONE' and o.digest ~ '^[a-f0-9]{64}$'
 and q.claim_kind='VERIFIED_TRANSACTION' and q.status in ('PENDING_SOURCE_PR','DRAFT_PR_OPEN','RELEASED')
 and e.kind='purchase' and e.category='notebook' and e.status='APPROVED' and e.transaction_verified and e.transaction_verified_by=actor
 and e.permission_confirmed and e.privacy_reviewed and e.transaction_amount>0 and e.approved_at is not null and e.transaction_verified_at is not null
 and length(trim(e.deal_code))>=3 and length(trim(e.verification_reference))>=4
 and i.approved_for_public and i.storage_path like e.id::text||'/%'
 and o.consent_at=e.approved_at and o.key='evidence/'||e.id::text||'/'||i.id::text||'.webp'
 and b.sha256=o.digest and b.consent_at=e.approved_at and b.busy is null and not b.tombstone and b.written_at is not null and b.etag is not null
 and u.active and u.role='owner' and mr.active and mr.role='owner'
 and m.site_id='amphon' and m.page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84')
 and m.enabled and m.expected_base_sha ~ '^[a-f0-9]{40}$' and m.reviewed_at<=now() and site.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-unified-astro7-20261118'

 for share of o,q,e,i,u,b,m,mr,site,p;
 return s;
exception when no_data_found or too_many_rows then raise exception 'V2_STAGE_NOT_READY' using errcode='22023';
end; $function$;

CREATE OR REPLACE FUNCTION evidence_internal.record_purchase_v2_review(p_stage uuid, p_digest text, p_target_sha text, p_brand text, p_province text, p_method text, p_title text, p_specs text, p_condition text, p_summary text, p_goods_received boolean, p_payment_confirmed boolean, p_not_voided boolean, p_visual_review boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare new_id uuid; actor uuid:=auth.uid();
begin
 if actor is null or not evidence_internal.live_session() then raise exception 'V2_ACCESS_DENIED' using errcode='42501'; end if;
 perform 1 from auth.sessions s where s.user_id=actor and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>now()) for share;
 if not found then raise exception 'V2_ACCESS_DENIED' using errcode='42501'; end if;
 if p_goods_received is not true or p_payment_confirmed is not true or p_not_voided is not true or p_visual_review is not true or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' or p_target_sha is null or p_target_sha !~ '^[a-f0-9]{40}$' then raise exception 'V2_ATTESTATION_REQUIRED' using errcode='22023'; end if;
 -- Lock all source, receipt, review actor and target rows against concurrent changes.
 perform 1 from evidence_internal.operations o
 join public.commerce_evidence_publication_requests q on q.id=o.request_id and q.private_media_key=o.key
 join public.trade_evidence e on e.id=q.evidence_id
 join public.trade_evidence_images i on i.id=q.image_id and i.evidence_id=e.id
 join public.profiles u on u.id=actor
 join evidence_internal.media b on b.key=o.key
 join public.commerce_evidence_page_source_mappings m on m.site_id=q.site_id and m.page_path=q.page_path
 join public.profiles mr on mr.id=m.reviewed_by
 join public.commerce_seo_sites site on site.id=m.site_id
 join public.commerce_seo_portfolio_projects p on p.site_id=m.site_id
 where o.id=p_stage and o.kind='STAGE' and o.state='DONE' and o.digest=p_digest
 and q.claim_kind='VERIFIED_TRANSACTION' and q.status in ('PENDING_SOURCE_PR','DRAFT_PR_OPEN','RELEASED')
 and e.kind='purchase' and e.category='notebook' and e.status='APPROVED' and e.transaction_verified and e.transaction_verified_by=actor
 and p_brand=(case when lower(btrim(coalesce(e.brand,''))) in ('acer','asus','dell','hp','lenovo','apple','other') then lower(btrim(e.brand)) else 'other' end) and (p_brand<>'apple' or (btrim(coalesce(e.model,'')) ~* '^macbook( |$)' and btrim(p_title) ~* '^(apple +)?macbook( |$)'))
 and e.permission_confirmed and e.privacy_reviewed and e.transaction_amount>0 and e.approved_at is not null and e.transaction_verified_at is not null
 and length(trim(e.deal_code))>=3 and length(trim(e.verification_reference))>=4
 and i.approved_for_public and i.storage_path like e.id::text||'/%'
 and o.consent_at=e.approved_at and o.key='evidence/'||e.id::text||'/'||i.id::text||'.webp'
 and b.sha256=p_digest and b.consent_at=e.approved_at and b.busy is null and not b.tombstone and b.written_at is not null and b.etag is not null
 and u.active and u.role='owner' and mr.active and mr.role='owner'
 and m.site_id='amphon' and m.page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84')
 and m.enabled and m.expected_base_sha=p_target_sha and m.reviewed_at<=now() and site.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-unified-astro7-20261118'
 for share of o,q,e,i,u,b,m,mr,site,p;
 if not found then raise exception 'V2_REVIEW_NOT_READY' using errcode='22023'; end if;
 insert into evidence_internal.purchase_publication_reviews_v2(
 public_id,evidence_id,image_id,stage_operation_id,reviewed_by,evidence_updated_at,image_storage_path,derivative_sha256,target_base_sha,target_page_path,source,goods_received,payment_confirmed,not_voided,visual_privacy_review,category,brand,province,method,source_category,source_brand,source_model,title,specs,condition,summary)
 select replace(gen_random_uuid()::text,'-',''),e.id,i.id,o.id,actor,e.updated_at,i.storage_path,o.digest,m.expected_base_sha,m.page_path,'OWNER_CHECKED_RECEIPT',true,true,true,true,'notebook',p_brand,p_province,p_method,e.category,e.brand,e.model,p_title,p_specs,p_condition,p_summary
 from evidence_internal.operations o join public.commerce_evidence_publication_requests q on q.id=o.request_id
 join public.trade_evidence e on e.id=q.evidence_id join public.trade_evidence_images i on i.id=q.image_id
 join public.commerce_evidence_page_source_mappings m on m.site_id=q.site_id and m.page_path=q.page_path where o.id=p_stage
 returning id into new_id;
 -- Validate same snapshot before returning; transaction rolls back on failure.
 perform evidence_internal.load_purchase_v2_snapshot(new_id);
 return new_id;
end; $function$;

CREATE OR REPLACE FUNCTION evidence_internal.load_purchase_v2_snapshot(p_review uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 and r.brand=(case when lower(btrim(coalesce(e.brand,''))) in ('acer','asus','dell','hp','lenovo','apple','other') then lower(btrim(e.brand)) else 'other' end) and (r.brand<>'apple' or (btrim(coalesce(e.model,'')) ~* '^macbook( |$)' and btrim(r.title) ~* '^(apple +)?macbook( |$)'))
 and o.kind='STAGE' and o.state='DONE' and o.digest=r.derivative_sha256 and o.consent_at=e.approved_at
 and o.key='evidence/'||e.id::text||'/'||i.id::text||'.webp'
 and q.claim_kind='VERIFIED_TRANSACTION' and q.status in ('PENDING_SOURCE_PR','DRAFT_PR_OPEN','RELEASED')
 and b.sha256=o.digest and b.consent_at=e.approved_at and not b.tombstone and b.busy is null and b.written_at is not null and b.etag is not null
 and m.site_id='amphon' and m.page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84')
 and m.enabled and m.reviewed_at is not null and m.reviewed_at<=now() and mr.active and mr.role='owner'
 and m.expected_base_sha=r.target_base_sha and m.page_path=r.target_page_path and m.reviewed_at<=r.reviewed_at and site.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-unified-astro7-20261118';
 if out_json is null then raise exception 'V2_REVIEW_NOT_READY' using errcode='22023'; end if;
 return out_json;
end; $function$;
