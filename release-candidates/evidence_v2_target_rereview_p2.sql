-- SOURCE-ONLY DRAFT. Generated as 20261205015217; no remote application.
-- Separate prerequisite for append-only Owner re-review of an existing stage.
-- Existing review validations stay intact; add the same Production guard to record RPC.
begin;
-- Mapping candidate must be installed first; all candidates remain source-only.
select evidence_internal.assert_p2_production_verified();
create temporary table p2_v2_rpc_security on commit drop as
select p.oid,p.proacl,p.proowner,p.prosecdef,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='evidence_internal' and p.proname='record_purchase_v2_review';
create temporary table p2_v2_before on commit drop as
select md5(coalesce(string_agg(to_jsonb(v)::text,'|' order by id),'')) fingerprint
from evidence_internal.purchase_publication_reviews_v2 v;
do $guard$
begin
 if (select count(*) from p2_v2_rpc_security)<>1 then raise exception 'P2_V2_RPC_DRIFT';end if;
 perform 1 from evidence_internal.policy where id and not publisher_queue_enabled and not cleanup_enabled for update;
 if not found then raise exception 'P2_V2_POLICY_DRIFT';end if;
 if pg_get_indexdef(to_regclass('evidence_internal.purchase_v2_one_active_review')) is distinct from
 'CREATE UNIQUE INDEX purchase_v2_one_active_review ON evidence_internal.purchase_publication_reviews_v2 USING btree (evidence_id, image_id, stage_operation_id) WHERE (revoked_at IS NULL)' then raise exception 'P2_V2_INDEX_DRIFT';end if;
 if not (select relrowsecurity from pg_class where oid='evidence_internal.purchase_publication_reviews_v2'::regclass) then raise exception 'P2_V2_RLS_DRIFT';end if;
end $guard$;
create unique index purchase_v2_one_active_review_per_target
on evidence_internal.purchase_publication_reviews_v2(evidence_id,image_id,stage_operation_id,target_base_sha) where revoked_at is null;
drop index evidence_internal.purchase_v2_one_active_review;
-- Existing RPC body plus one Production guard; CREATE OR REPLACE preserves ACL.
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
 perform evidence_internal.assert_p2_production_verified();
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

do $post$
begin
 if exists(select 1 from p2_v2_rpc_security b join pg_proc p on p.oid=b.oid
 where (p.proacl,p.proowner,p.prosecdef,p.proconfig) is distinct from (b.proacl,b.proowner,b.prosecdef,b.proconfig)) then raise exception 'P2_V2_RPC_SECURITY_CHANGED';end if;
 if (select fingerprint from p2_v2_before) is distinct from
 (select md5(coalesce(string_agg(to_jsonb(v)::text,'|' order by id),'')) from evidence_internal.purchase_publication_reviews_v2 v)
 then raise exception 'P2_V2_HISTORY_CHANGED';end if;
end $post$;
commit;
