-- Approved dark installation only. Exact QA-passed candidate db8ebeb0e042603926a349f9a283e4f2f778255d.
-- Strip all new GRANT statements; neither public RPC nor server credential is enabled.
do $$
begin
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='evidence_internal' and c.relname like 'purchase%v2%') or exists(select 1 from pg_proc f join pg_namespace n on n.oid=f.pronamespace where n.nspname in ('public','evidence_internal') and f.proname like '%v2%' and (f.proname like '%purchase%' or f.proname like 'evidence_v2%')) then raise exception 'V2_DARK_ALREADY_PRESENT';end if;
 if not exists(select 1 from evidence_internal.policy where id and publisher_queue_enabled and not cleanup_enabled) or not exists(select 1 from public.commerce_seo_portfolio_projects where site_id='amphon' and mapping_status='VERIFIED' and not central_deploy_allowed) then raise exception 'V1_SAFETY_DRIFT';end if;
end $$;

-- candidate: purchase_publication_reviews_v2.sql blob a0e982e037ef7cf1981a367838740670f1df5c63
-- V2 DRAFT ONLY. Do not apply. Existing V1 is unchanged.
-- No public view, direct client grant or RPC in this candidate.
-- Review must be written by a future dedicated authenticated-owner RPC which
-- re-reads receipt, current evidence+image+STAGE digest and owner live session.
create table evidence_internal.purchase_publication_reviews_v2 (
 id uuid primary key default gen_random_uuid(),
 public_id text not null unique check(public_id ~ '^[a-f0-9]{32}$'),
 evidence_id uuid not null references public.trade_evidence(id) on delete restrict,
 image_id uuid not null references public.trade_evidence_images(id) on delete restrict,
 stage_operation_id uuid not null references evidence_internal.operations(id) on delete restrict,
 reviewed_by uuid not null references public.profiles(id) on delete restrict,
 reviewed_at timestamptz not null default now(),
 evidence_updated_at timestamptz not null,
 image_storage_path text not null,
 derivative_sha256 text not null check(derivative_sha256 ~ '^[a-f0-9]{64}$'),
 target_base_sha text not null check(target_base_sha ~ '^[a-f0-9]{40}$'),
 target_page_path text not null,
 source text not null check(source='OWNER_CHECKED_RECEIPT'),
 goods_received boolean not null check(goods_received),
 payment_confirmed boolean not null check(payment_confirmed),
 not_voided boolean not null check(not_voided),
 visual_privacy_review boolean not null check(visual_privacy_review),
 category text not null check(category='notebook'),
 brand text not null check(brand in ('acer','asus','dell','hp','lenovo','apple','other')),
 province text not null check(province in ('อุบลราชธานี','ขอนแก่น','ชลบุรี','กรุงเทพมหานคร','นครราชสีมา','จันทบุรี')),
 method text not null check(method in ('STORE','ON_SITE','SHIPPING','CORPORATE_ON_SITE')),
 source_category text not null, source_brand text, source_model text,
 title text not null check(length(title) between 2 and 100),
 specs text not null check(length(specs) between 2 and 180),
 condition text not null default '' check(length(condition)<=120),
 summary text not null check(length(summary) between 2 and 280),
 revoked_at timestamptz,
 check(method<>'STORE' or province='อุบลราชธานี')
);
alter table evidence_internal.purchase_publication_reviews_v2 enable row level security;
revoke all on evidence_internal.purchase_publication_reviews_v2 from public,anon,authenticated,service_role;
-- No broad policy; only a reviewed least-privilege RPC may be added later.

create unique index purchase_v2_one_active_review on evidence_internal.purchase_publication_reviews_v2(evidence_id,image_id,stage_operation_id) where revoked_at is null;


-- candidate: purchase_publication_adapter_v2.sql blob 2c31a6886afcf3c12c6b5df69013e1d2b9ba61a3
-- V2 RELEASE CANDIDATE ONLY. Do not apply to production or expose a route.
-- Requires purchase_publication_reviews_v2.sql. No API grants or storage writes.
-- V1 media.terminal_at is NOT NULL DEFAULT now(), a retention timestamp, not a
-- revocation flag. Active exact receipt, live consent, tombstone=false, no busy
-- operation and written bytes are the authorization gates. Never reset terminal_at.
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
end; $$;
revoke all on function evidence_internal.load_purchase_v2_snapshot(uuid) from public,anon,authenticated,service_role;
-- Deliberately no public RPC or direct grants. Owner-authorized bridge and actual
-- derivative review writer remain independent release gates.

-- Internal candidate writer. Only human attestations and the exact observed
-- derivative digest are supplied by the reviewed future server UI; all identities,
-- revision, current consent, source facts and destination are derived from the DB.
-- No client grants. Do NOT wire this before the exact derivative preview/approval flow.
create function evidence_internal.record_purchase_v2_review(
 p_stage uuid, p_digest text, p_target_sha text, p_brand text, p_province text, p_method text,
 p_title text, p_specs text, p_condition text, p_summary text,
 p_goods_received boolean, p_payment_confirmed boolean, p_not_voided boolean, p_visual_review boolean
) returns uuid language plpgsql security definer set search_path to '' as $$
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
end; $$;
revoke all on function evidence_internal.record_purchase_v2_review(uuid,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,boolean) from public,anon,authenticated,service_role;


-- candidate: purchase_publication_preview_v2.sql blob 67a3b5a455541a40244f391830b9c9a274d9233a
-- DRAFT ONLY. No public endpoint, grants, or production application.
-- Requires the V2 review table and private adapter candidates.
create table evidence_internal.purchase_v2_preview_tickets (
 token_hash text primary key check(token_hash ~ '^[a-f0-9]{64}$'),
 owner_id uuid not null references public.profiles(id) on delete restrict,
 session_id uuid not null,
 evidence_id uuid not null references public.trade_evidence(id) on delete restrict,
 snapshot jsonb not null,
 expires_at timestamptz not null,
 consumed_at timestamptz
);
alter table evidence_internal.purchase_v2_preview_tickets enable row level security;
revoke all on evidence_internal.purchase_v2_preview_tickets from public,anon,authenticated,service_role;

-- Single eligible stage per pilot evidence; ambiguity fails closed.
create function evidence_internal.load_purchase_v2_stage(p_evidence uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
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
end; $$;
revoke all on function evidence_internal.load_purchase_v2_stage(uuid) from public,anon,authenticated,service_role;

-- Hash of cryptographically random opaque token, supplied only by trusted server.
-- Expiry uses DB clock; snapshot independently loaded, never trusted from client.
create function evidence_internal.issue_purchase_v2_ticket(p_hash text,p_evidence uuid,p_snapshot jsonb)
returns void language plpgsql security definer set search_path to '' as $$
declare s jsonb;
begin
 s:=evidence_internal.load_purchase_v2_stage(p_evidence);
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or s is distinct from p_snapshot then raise exception 'V2_TICKET_DENIED' using errcode='22023'; end if;
 insert into evidence_internal.purchase_v2_preview_tickets(token_hash,owner_id,session_id,evidence_id,snapshot,expires_at)
 values(p_hash,auth.uid(),(auth.jwt()->>'session_id')::uuid,p_evidence,s,clock_timestamp()+interval '120 seconds');
end; $$;
revoke all on function evidence_internal.issue_purchase_v2_ticket(text,uuid,jsonb) from public,anon,authenticated,service_role;

-- Same transaction as record + adapter validation; no standalone public RPC.
create function evidence_internal.consume_purchase_v2_ticket(p_hash text,p_evidence uuid,p_snapshot jsonb)
returns void language plpgsql security definer set search_path to '' as $$
declare s jsonb;
begin
 s:=evidence_internal.load_purchase_v2_stage(p_evidence);
 if s is distinct from p_snapshot then raise exception 'V2_TICKET_DENIED' using errcode='22023'; end if;
 update evidence_internal.purchase_v2_preview_tickets
 set consumed_at=clock_timestamp()
 where token_hash=p_hash and owner_id=auth.uid() and session_id=(auth.jwt()->>'session_id')::uuid
 and evidence_id=p_evidence and snapshot=s and consumed_at is null and expires_at>clock_timestamp();
 if not found then raise exception 'V2_TICKET_DENIED' using errcode='22023'; end if;
end; $$;
revoke all on function evidence_internal.consume_purchase_v2_ticket(text,uuid,jsonb) from public,anon,authenticated,service_role;
-- No automatic deletion: retention cleanup requires separate review.


-- candidate: purchase_publication_free_proof_v2.sql blob 5197f56b909e6eec7ef73b969dd049ebdad54849
-- Free-plan candidate. No production application, no public media.
-- One durable proof of a full Sharp decode, produced ONLY by the protected
-- existing GitHub Actions runner. The live Worker must rehash actual bytes.
create table evidence_internal.purchase_v2_sharp_proofs (
 stage_id uuid primary key references evidence_internal.operations(id) on delete restrict,
 snapshot jsonb not null,
 digest text not null check(digest ~ '^[a-f0-9]{64}$'),
 etag text not null,
 bytes integer not null check(bytes between 12 and 1048576),
 width integer not null check(width between 1 and 1400),
 height integer not null check(height between 1 and 25000),
 target_sha text not null check(target_sha ~ '^[a-f0-9]{40}$'),
 build_id uuid not null,
 version_id uuid not null,
 workflow_run_id bigint not null check(workflow_run_id>0),
 verified_at timestamptz not null default now(),
 check(width::bigint*height<=25000000)
);
alter table evidence_internal.purchase_v2_sharp_proofs enable row level security;
revoke all on evidence_internal.purchase_v2_sharp_proofs from public,anon,authenticated,service_role;

-- Exact SQL source gate mirrors the owner stage loader, but deliberately does
-- NOT create a human session. This is a service-only mechanical inspection.
create function evidence_internal.record_purchase_v2_sharp_proof(
 p_request uuid,p_stage uuid,p_digest text,p_etag text,p_bytes integer,
 p_width integer,p_height integer,p_sha text,p_build uuid,p_version uuid,p_run bigint
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare s jsonb;
begin
 select jsonb_build_object('evidence_id',e.id,'stage_id',o.id,'digest',o.digest,'target_sha',m.expected_base_sha,'key',o.key,'etag',b.etag,
 'revision',jsonb_build_array(e.updated_at,e.approved_at,e.transaction_verified_at,i.id,i.storage_path,q.id,q.status,m.site_id,m.page_path,m.reviewed_at,m.reviewed_by,m.source_path,b.written_at,b.consent_at))
 into strict s
 from evidence_internal.operations o
 join public.commerce_evidence_publication_requests q on q.id=o.request_id and q.private_media_key=o.key
 join public.trade_evidence e on e.id=q.evidence_id
 join public.trade_evidence_images i on i.id=q.image_id and i.evidence_id=e.id
 join public.profiles u on u.id=e.transaction_verified_by
 join public.profiles requester on requester.id=q.requested_by
 join evidence_internal.media b on b.key=o.key
 join public.commerce_evidence_page_source_mappings m on m.site_id=q.site_id and m.page_path=q.page_path
 join public.profiles mr on mr.id=m.reviewed_by
 join public.commerce_seo_sites site on site.id=m.site_id
 join public.commerce_seo_portfolio_projects p on p.site_id=m.site_id
 where q.id=p_request and o.kind='STAGE' and o.state='DONE' and o.digest ~ '^[a-f0-9]{64}$'
 and q.claim_kind='VERIFIED_TRANSACTION' and q.status='DRAFT_PR_OPEN'
 and e.kind='purchase' and e.category='notebook' and e.status='APPROVED' and e.transaction_verified and e.transaction_verified_by is not null
 and e.permission_confirmed and e.privacy_reviewed and e.transaction_amount>0 and e.approved_at is not null and e.transaction_verified_at is not null
 and length(trim(e.deal_code))>=3 and length(trim(e.verification_reference))>=4
 and i.approved_for_public and i.storage_path like e.id::text||'/%'
 and o.consent_at=e.approved_at and o.key='evidence/'||e.id::text||'/'||i.id::text||'.webp'
 and b.sha256=o.digest and b.consent_at=e.approved_at and b.busy is null and not b.tombstone and b.written_at is not null and b.etag is not null
 and u.active and u.role='owner' and requester.active and requester.role='owner' and mr.active and mr.role='owner'
 and m.site_id='amphon' and m.page_path in ('/บริการ/รับซื้อโน๊ตบุ๊ค','/%E0%B8%9A%E0%B8%A3%E0%B8%B4%E0%B8%81%E0%B8%B2%E0%B8%A3/%E0%B8%A3%E0%B8%B1%E0%B8%9A%E0%B8%8B%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B9%82%E0%B8%99%E0%B9%8A%E0%B8%95%E0%B8%9A%E0%B8%B8%E0%B9%8A%E0%B8%84')
 and m.enabled and m.expected_base_sha ~ '^[a-f0-9]{40}$' and m.reviewed_at<=now() and site.enabled and p.mapping_status='VERIFIED' and not p.central_deploy_allowed
 and p.production_repo='noteroru2/amphon.co.th' and p.production_branch='release/cloudflare-unified-astro7-20261118'


 and o.id=p_stage and o.digest=p_digest and b.etag=p_etag and m.expected_base_sha=p_sha
 and o.checkpoints->'object'->>'etag'=p_etag and o.checkpoints->'object'->>'sha256'=p_digest
 and o.checkpoints->'object'->>'bytes'=p_bytes::text
 for share of o,q,e,i,u,b,m,mr,site,p,requester;
 insert into evidence_internal.purchase_v2_sharp_proofs(stage_id,snapshot,digest,etag,bytes,width,height,target_sha,build_id,version_id,workflow_run_id)
 values(p_stage,s,p_digest,p_etag,p_bytes,p_width,p_height,p_sha,p_build,p_version,p_run)
 on conflict(stage_id) do update set snapshot=excluded.snapshot,digest=excluded.digest,etag=excluded.etag,bytes=excluded.bytes,width=excluded.width,height=excluded.height,target_sha=excluded.target_sha,build_id=excluded.build_id,version_id=excluded.version_id,workflow_run_id=excluded.workflow_run_id,verified_at=now();
 return jsonb_build_object('status','SHARP_PROOF_PRIVATE_ONLY','media_public',false,'production_deployed',false);
exception when no_data_found or too_many_rows then raise exception 'V2_SHARP_PROOF_NOT_READY' using errcode='22023';
end; $$;
revoke all on function evidence_internal.record_purchase_v2_sharp_proof(uuid,uuid,text,text,integer,integer,integer,text,uuid,uuid,bigint) from public,anon,authenticated,service_role;

-- Service-only invoker wrapper, matching the existing protected workflow
-- credential. No browser grant. No direct grants on proof table.
create function public.evidence_v2_record_sharp_proof(
 p_request uuid,p_stage uuid,p_digest text,p_etag text,p_bytes integer,
 p_width integer,p_height integer,p_sha text,p_build uuid,p_version uuid,p_run bigint
) returns jsonb language sql security invoker set search_path to '' as $$
 select evidence_internal.record_purchase_v2_sharp_proof(p_request,p_stage,p_digest,p_etag,p_bytes,p_width,p_height,p_sha,p_build,p_version,p_run)
$$;
revoke all on function public.evidence_v2_record_sharp_proof(uuid,uuid,text,text,integer,integer,integer,text,uuid,uuid,bigint) from public,anon,authenticated,service_role;
-- Proof is private, not a review, release, or permission to serve publicly.


-- candidate: purchase_publication_free_bridge_v2.sql blob 0fbbc23f25fc1d33b7d5f85a7e02ec6014849f1b
-- DRAFT: no deploy, no production application. Free pilot only.
-- Install after reviews, adapter, preview and free_proof candidates.
-- No service-role secret in Worker/browser. PostgREST verifies the real user JWT.
-- A separately provisioned 256-bit Worker-only capability is an additional
-- boundary; DB stores only its SHA-256. Never log the capability or RPC body.
create table evidence_internal.purchase_v2_free_policy (
 id boolean primary key default true check(id),
 enabled boolean not null default false,
 capability_hash text check(capability_hash ~ '^[a-f0-9]{64}$'),
 budget_day date not null default (now() at time zone 'UTC')::date,
 used_today integer not null default 0 check(used_today between 0 and 20),
 used_total integer not null default 0 check(used_total between 0 and 100)
);
insert into evidence_internal.purchase_v2_free_policy(id) values(true);
alter table evidence_internal.purchase_v2_free_policy enable row level security;
revoke all on evidence_internal.purchase_v2_free_policy from public,anon,authenticated,service_role;
create table evidence_internal.purchase_v2_free_attempts (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references public.profiles(id) on delete restrict,
 session_id uuid not null,
 evidence_id uuid not null references public.trade_evidence(id) on delete restrict,
 bundle jsonb not null,
 expires_at timestamptz not null,
 finished_at timestamptz,
 ticket_hash text unique check(ticket_hash ~ '^[a-f0-9]{64}$'),
 ticket_used_at timestamptz
);
alter table evidence_internal.purchase_v2_free_attempts enable row level security;
revoke all on evidence_internal.purchase_v2_free_attempts from public,anon,authenticated,service_role;
create function evidence_internal.load_purchase_v2_free_bundle(p_evidence uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare s jsonb; p evidence_internal.purchase_v2_sharp_proofs%rowtype;
begin
 s:=evidence_internal.load_purchase_v2_stage(p_evidence);
 select * into strict p from evidence_internal.purchase_v2_sharp_proofs
 where stage_id=(s->>'stage_id')::uuid and snapshot=s and digest=s->>'digest' and etag=s->>'etag' and target_sha=s->>'target_sha' for share;
 return jsonb_build_object('stage',s,'proof',to_jsonb(p));
exception when no_data_found or too_many_rows then raise exception 'V2_FREE_PROOF_REQUIRED' using errcode='22023';
end; $$;
revoke all on function evidence_internal.load_purchase_v2_free_bundle(uuid) from public,anon,authenticated,service_role;

create function evidence_internal.purchase_v2_free_bridge(p_action text,p_evidence uuid,p_capability text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare actor uuid:=auth.uid(); sid uuid; pol evidence_internal.purchase_v2_free_policy%rowtype;
 a evidence_internal.purchase_v2_free_attempts%rowtype; t evidence_internal.purchase_v2_free_attempts%rowtype;
 bundle jsonb; stage jsonb; f jsonb; rid uuid; today date:=(clock_timestamp() at time zone 'UTC')::date;
 k text; val text; snap jsonb;
begin
 if actor is null or not evidence_internal.live_session() then raise exception 'V2_FREE_DENIED' using errcode='42501';end if;
 sid:=(auth.jwt()->>'session_id')::uuid;
 perform 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>clock_timestamp()) for share;
 if not found then raise exception 'V2_FREE_DENIED' using errcode='42501';end if;
 perform 1 from public.profiles where id=actor and active and role='owner' for share;
 if not found then raise exception 'V2_FREE_DENIED' using errcode='42501';end if;
 if p_capability is null or p_capability !~ '^[a-f0-9]{64}$' or p_action is null or p_action not in ('START','RECHECK','ISSUE','APPROVE') or jsonb_typeof(p_input) is distinct from 'object' then raise exception 'V2_FREE_DENIED' using errcode='42501';end if;
 select * into strict pol from evidence_internal.purchase_v2_free_policy where id for update;
 if not pol.enabled or pol.capability_hash is null or pol.capability_hash<>encode(sha256(convert_to(p_capability,'UTF8')),'hex') then raise exception 'V2_FREE_DENIED' using errcode='42501';end if;
 bundle:=evidence_internal.load_purchase_v2_free_bundle(p_evidence);
 stage:=bundle->'stage';
 if p_action='START' then
  if p_input<>'{}'::jsonb or pol.used_total>=100 or (pol.budget_day=today and pol.used_today>=20) then raise exception 'V2_FREE_BUDGET_OR_INPUT' using errcode='22023';end if;
  update evidence_internal.purchase_v2_free_policy set budget_day=today,used_today=case when budget_day=today then used_today+1 else 1 end,used_total=used_total+1 where id;
  insert into evidence_internal.purchase_v2_free_attempts(owner_id,session_id,evidence_id,bundle,expires_at)
   values(actor,sid,p_evidence,bundle,clock_timestamp()+interval '120 seconds') returning * into a;
  return bundle||jsonb_build_object('attempt_id',a.id);
 end if;
 select * into strict a from evidence_internal.purchase_v2_free_attempts where id=(p_input->>'attempt_id')::uuid and owner_id=actor and session_id=sid and evidence_id=p_evidence and finished_at is null and expires_at>clock_timestamp() for update;
 if a.bundle is distinct from bundle then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
 if p_action='RECHECK' then return bundle||jsonb_build_object('attempt_id',a.id);end if;
 -- Every completed attempt is single use. Approval additionally consumes
 -- the preview ticket tied to the exact verified bytes, proof and session.
 if p_action='ISSUE' then
  if (p_input->>'ticket_hash') is null or (p_input->>'ticket_hash') !~ '^[a-f0-9]{64}$' then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
  update evidence_internal.purchase_v2_free_attempts set finished_at=clock_timestamp(),ticket_hash=p_input->>'ticket_hash',expires_at=clock_timestamp()+interval '120 seconds' where id=a.id;
  return jsonb_build_object('status','PREVIEW_PRIVATE_ONLY');
 end if;
 if p_input->'attestations' is distinct from '[true,true,true,true]'::jsonb or p_input->>'digest' is distinct from stage->>'digest' or (p_input->>'ticket_hash') is null or (p_input->>'ticket_hash') !~ '^[a-f0-9]{64}$' then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
 select * into strict t from evidence_internal.purchase_v2_free_attempts where ticket_hash=p_input->>'ticket_hash' and owner_id=actor and session_id=sid and evidence_id=p_evidence and finished_at is not null and ticket_used_at is null and expires_at>clock_timestamp() for update;
 if t.bundle is distinct from bundle then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
 f:=p_input->'fields';
 if jsonb_typeof(f) is distinct from 'object' or (select count(*) from jsonb_object_keys(f))<>7 or not (f ?& array['brand','province','method','title','specs','condition','summary']) then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
 foreach k in array array['brand','province','method','title','specs','condition','summary'] loop
  if jsonb_typeof(f->k) is distinct from 'string' then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
  val:=btrim(f->>k);
  if val ~ '[[:cntrl:]<>{}\[\]\\]' or position(chr(96) in val)>0 or val ~* 'https?:|www\.|@|(\+66|0[689])[0-9 .-]{8,13}|[0-9]{10,}|serial|imei|เลขบัญชี|บัตรประชาชน|เลขเครื่อง|ที่อยู่ลูกค้า' then raise exception 'V2_FREE_UNSAFE_TEXT' using errcode='22023';end if;
 end loop;
 rid:=evidence_internal.record_purchase_v2_review((stage->>'stage_id')::uuid,stage->>'digest',stage->>'target_sha',f->>'brand',f->>'province',f->>'method',btrim(f->>'title'),btrim(f->>'specs'),btrim(f->>'condition'),btrim(f->>'summary'),true,true,true,true);
 snap:=evidence_internal.load_purchase_v2_snapshot(rid);
 if (snap->'evidence'->>'quantity')::int not between 1 and 10000 or (snap->'evidence'->>'quantity') is null or (snap->'evidence'->>'occurred_on')::date>today or snap->'evidence'->>'occurred_on' is null or snap->'review'->>'derivative_sha256' is distinct from stage->>'digest' then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
 update evidence_internal.purchase_v2_free_attempts set ticket_used_at=clock_timestamp() where id=t.id;
 update evidence_internal.purchase_v2_free_attempts set finished_at=clock_timestamp() where id=a.id;
 return jsonb_build_object('status','REVIEWED_PRIVATE_ONLY','media_public',false,'public_release',false,'production_deployed',false);
exception when no_data_found or too_many_rows then raise exception 'V2_FREE_DENIED' using errcode='22023';
end; $$;
revoke all on function evidence_internal.purchase_v2_free_bridge(text,uuid,text,jsonb) from public,anon,authenticated,service_role;
create function public.evidence_v2_free_review(p_action text,p_evidence uuid,p_capability text,p_input jsonb)
returns jsonb language sql security invoker set search_path to '' as $$
 select evidence_internal.purchase_v2_free_bridge(p_action,p_evidence,p_capability,p_input)
$$;
revoke all on function public.evidence_v2_free_review(text,uuid,text,jsonb) from public,anon,authenticated,service_role;
-- The bridge remains disabled until separate Owner approval, exact runtime
-- deployment, billing/usage preflight, and capability provisioning.

do $$
declare ro text; f record; t record; n int;
begin
 select count(*) into n from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='evidence_internal' and c.relkind='r' and c.relname in ('purchase_publication_reviews_v2','purchase_v2_preview_tickets','purchase_v2_sharp_proofs','purchase_v2_free_policy','purchase_v2_free_attempts') and c.relrowsecurity;
 if n<>5 then raise exception 'V2_DARK_RLS_COUNT';end if;
 select count(*) into n from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname in ('public','evidence_internal') and p.proname like '%v2%' and (p.proname like '%purchase%' or p.proname like 'evidence_v2%');
 if n<>10 then raise exception 'V2_DARK_FUNCTION_COUNT';end if;
 for t in select c.oid,c.relname from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='evidence_internal' and c.relkind='r' and c.relname in ('purchase_publication_reviews_v2','purchase_v2_preview_tickets','purchase_v2_sharp_proofs','purchase_v2_free_policy','purchase_v2_free_attempts') loop
  foreach ro in array array['anon','authenticated','service_role'] loop
   if has_table_privilege(ro,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'V2_DARK_TABLE_GRANT';end if;
  end loop;
 end loop;
 for f in select p.oid,p.proname from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname in ('public','evidence_internal') and p.proname like '%v2%' and (p.proname like '%purchase%' or p.proname like 'evidence_v2%') loop
  foreach ro in array array['anon','authenticated','service_role'] loop
   if has_function_privilege(ro,f.oid,'EXECUTE') then raise exception 'V2_DARK_EXECUTE_GRANT';end if;
  end loop;
 end loop;
 if not exists(select 1 from evidence_internal.purchase_v2_free_policy where id and not enabled and capability_hash is null and used_today=0 and used_total=0) then raise exception 'V2_DARK_POLICY';end if;
 if exists(select 1 from evidence_internal.purchase_publication_reviews_v2) or exists(select 1 from evidence_internal.purchase_v2_sharp_proofs) or exists(select 1 from evidence_internal.purchase_v2_preview_tickets) or exists(select 1 from evidence_internal.purchase_v2_free_attempts) then raise exception 'V2_DARK_DATA';end if;
 if not exists(select 1 from evidence_internal.policy where id and publisher_queue_enabled and not cleanup_enabled) or not exists(select 1 from public.commerce_seo_portfolio_projects where site_id='amphon' and mapping_status='VERIFIED' and not central_deploy_allowed) then raise exception 'V1_SAFETY_DRIFT';end if;
end $$;
