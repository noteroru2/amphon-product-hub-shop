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
grant usage on schema evidence_internal to service_role;
grant execute on function evidence_internal.record_purchase_v2_sharp_proof(uuid,uuid,text,text,integer,integer,integer,text,uuid,uuid,bigint) to service_role;
create function public.evidence_v2_record_sharp_proof(
 p_request uuid,p_stage uuid,p_digest text,p_etag text,p_bytes integer,
 p_width integer,p_height integer,p_sha text,p_build uuid,p_version uuid,p_run bigint
) returns jsonb language sql security invoker set search_path to '' as $$
 select evidence_internal.record_purchase_v2_sharp_proof(p_request,p_stage,p_digest,p_etag,p_bytes,p_width,p_height,p_sha,p_build,p_version,p_run)
$$;
revoke all on function public.evidence_v2_record_sharp_proof(uuid,uuid,text,text,integer,integer,integer,text,uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.evidence_v2_record_sharp_proof(uuid,uuid,text,text,integer,integer,integer,text,uuid,uuid,bigint) to service_role;
-- Proof is private, not a review, release, or permission to serve publicly.
