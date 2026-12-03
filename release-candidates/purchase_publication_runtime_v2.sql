-- DRAFT ONLY. Dedicated server roles; NOLOGIN until a separately approved
-- credential provisioning action. Never grant either role to API/browser roles.
-- Apply only after isolated lab and deployment review.
create role evidence_v2_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role evidence_v2_login nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant evidence_v2_runtime to evidence_v2_login with inherit false, set true;
grant usage on schema evidence_internal to evidence_v2_runtime;
create function evidence_internal.verify_purchase_v2_actor()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare actor uuid:=auth.uid(); sid text:=auth.jwt()->>'session_id';
begin
 if actor is null or not evidence_internal.live_session() then raise exception 'V2_ACCESS_DENIED' using errcode='42501'; end if;
 perform 1 from auth.sessions where user_id=actor and id::text=sid and (not_after is null or not_after>clock_timestamp()) for share;
 if not found then raise exception 'V2_ACCESS_DENIED' using errcode='42501';end if;
 perform 1 from public.profiles where id=actor and role='owner' and active for share;
 if not found then raise exception 'V2_ACCESS_DENIED' using errcode='42501';end if;
 return jsonb_build_object('owner_id',actor,'session_id',sid);
end; $$;
revoke all on function evidence_internal.verify_purchase_v2_actor() from public,anon,authenticated,service_role;
grant execute on function evidence_internal.verify_purchase_v2_actor() to evidence_v2_runtime;
grant execute on function evidence_internal.load_purchase_v2_stage(uuid) to evidence_v2_runtime;
grant execute on function evidence_internal.issue_purchase_v2_ticket(text,uuid,jsonb) to evidence_v2_runtime;
grant execute on function evidence_internal.consume_purchase_v2_ticket(text,uuid,jsonb) to evidence_v2_runtime;
grant execute on function evidence_internal.record_purchase_v2_review(uuid,text,text,text,text,text,text,text,text,text,boolean,boolean,boolean,boolean) to evidence_v2_runtime;
grant execute on function evidence_internal.load_purchase_v2_snapshot(uuid) to evidence_v2_runtime;
-- No table grants, no V1 operation/cleanup/queue grants, no API-exposed RPC.
