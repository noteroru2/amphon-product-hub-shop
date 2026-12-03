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
