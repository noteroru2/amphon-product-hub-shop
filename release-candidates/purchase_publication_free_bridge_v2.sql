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
 if p_capability is null or p_capability !~ '^[a-f0-9]{64}$' or p_action not in ('START','RECHECK','ISSUE','APPROVE') or jsonb_typeof(p_input) is distinct from 'object' then raise exception 'V2_FREE_DENIED' using errcode='42501';end if;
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
 select * into strict a from evidence_internal.purchase_v2_free_attempts where id=(p_input->>'attempt_id')::uuid and owner_id=actor and session_id=sid and evidence_id=p_evidence and purchase_v2_free_attempts.bundle=evidence_internal.load_purchase_v2_free_bundle(p_evidence) and finished_at is null and expires_at>clock_timestamp() for update;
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
 if (snap->'evidence'->>'quantity')::int not between 1 and 10000 or (snap->'evidence'->>'occurred_on')::date>today or snap->'evidence'->>'occurred_on' is null or snap->'review'->>'derivative_sha256' is distinct from stage->>'digest' then raise exception 'V2_FREE_DENIED' using errcode='22023';end if;
 update evidence_internal.purchase_v2_free_attempts set ticket_used_at=clock_timestamp() where id=t.id;
 update evidence_internal.purchase_v2_free_attempts set finished_at=clock_timestamp() where id=a.id;
 return jsonb_build_object('status','REVIEWED_PRIVATE_ONLY','media_public',false,'public_release',false,'production_deployed',false);
exception when no_data_found or too_many_rows then raise exception 'V2_FREE_DENIED' using errcode='22023';
end; $$;
revoke all on function evidence_internal.purchase_v2_free_bridge(text,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant usage on schema evidence_internal to authenticated;
grant execute on function evidence_internal.purchase_v2_free_bridge(text,uuid,text,jsonb) to authenticated;
create function public.evidence_v2_free_review(p_action text,p_evidence uuid,p_capability text,p_input jsonb)
returns jsonb language sql security invoker set search_path to '' as $$
 select evidence_internal.purchase_v2_free_bridge(p_action,p_evidence,p_capability,p_input)
$$;
revoke all on function public.evidence_v2_free_review(text,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.evidence_v2_free_review(text,uuid,text,jsonb) to authenticated;
-- The bridge remains disabled until separate Owner approval, exact runtime
-- deployment, billing/usage preflight, and capability provisioning.
