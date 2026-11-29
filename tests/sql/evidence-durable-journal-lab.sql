\set ON_ERROR_STOP on
-- Disposable postgres only. Never run against a hosted or restored business DB.
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA evidence_internal;
GRANT USAGE ON SCHEMA auth,evidence_internal TO authenticated,service_role;
CREATE TABLE auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;
CREATE TABLE public.profiles(id uuid primary key,role text,active boolean);
CREATE TABLE public.trade_evidence(id uuid primary key,status text,permission_confirmed boolean,privacy_reviewed boolean,approved_at timestamptz);
CREATE TABLE public.trade_evidence_images(id uuid primary key,evidence_id uuid,approved_for_public boolean,storage_path text);
CREATE TABLE public.commerce_evidence_publication_requests(id uuid primary key,private_media_key text not null,status text,evidence_id uuid,image_id uuid,requested_by uuid,draft_pr_number int,draft_pr_url text,draft_commit_sha text);
CREATE FUNCTION evidence_internal.live_session() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id::text=auth.jwt()->>'session_id' AND s.user_id=auth.uid() AND (s.not_after IS NULL OR s.not_after>now())) $$;
REVOKE ALL ON FUNCTION evidence_internal.live_session() FROM public,anon;
GRANT EXECUTE ON FUNCTION evidence_internal.live_session() TO authenticated;
\ir ../../release-candidates/evidence_durable_journal.sql
INSERT INTO public.profiles VALUES('00000000-0000-4000-8000-000000000001','owner',true);
INSERT INTO auth.sessions VALUES('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',null);
INSERT INTO public.trade_evidence VALUES('00000000-0000-4000-8000-000000000003','APPROVED',true,true,now());
INSERT INTO public.trade_evidence_images VALUES('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000003',true,'synthetic');
INSERT INTO public.commerce_evidence_publication_requests(id,private_media_key,status,evidence_id,image_id,requested_by) VALUES('00000000-0000-4000-8000-000000000005','evidence/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004.webp','PENDING_SOURCE_PR','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001');
DO $$ BEGIN
 IF has_function_privilege('anon','public.evidence_operation(text,jsonb)','EXECUTE') OR has_function_privilege('authenticated','public.evidence_operation(text,jsonb)','EXECUTE') OR NOT has_function_privilege('service_role','public.evidence_operation(text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'journal ACL failed'; END IF;
 IF NOT has_function_privilege('authenticated','evidence_internal.live_session()','EXECUTE') THEN RAISE EXCEPTION 'old helper ACL changed'; END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='evidence_internal' AND c.relkind='r' AND c.relrowsecurity)<>5 THEN RAISE EXCEPTION 'RLS count'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE k text:='evidence/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004.webp'; t text:='00000000-0000-4000-8000-000000000006'; req text:='00000000-0000-4000-8000-000000000005'; input jsonb; op jsonb; args jsonb;
BEGIN
 input:=jsonb_build_object('kind','STAGE','op_key','STAGE:'||k,'key',k,'request_id',req,'token',t,'fingerprint',repeat('a',64),'digest',repeat('b',64));
 op:=public.evidence_operation('begin',input);
 IF public.evidence_operation('begin',input)->>'id' IS DISTINCT FROM op->>'id' THEN RAISE EXCEPTION 'idempotency failed'; END IF;
 args:=jsonb_build_object('id',op->>'id','token',t);
 BEGIN PERFORM public.evidence_operation('begin',input||jsonb_build_object('fingerprint',repeat('c',64))); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'EVIDENCE_OPERATION_CONFLICT' THEN RAISE; END IF; END;
 BEGIN PERFORM public.evidence_operation('checkpoint',args||'{"phase":"object","value":null}'::jsonb); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'EVIDENCE_CHECKPOINT_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.evidence_operation('checkpoint',args||'{"phase":"object","value":{}}'::jsonb); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'EVIDENCE_CHECKPOINT_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.evidence_operation('assert',args||'{"token":"00000000-0000-4000-8000-000000000099"}'::jsonb); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'EVIDENCE_OPERATION_FENCED' THEN RAISE; END IF; END;
 PERFORM public.evidence_operation('checkpoint',args||jsonb_build_object('phase','object','value',jsonb_build_object('etag','synthetic-etag','sha256',repeat('b',64),'bytes',1)));
 IF public.evidence_operation('finish',args)->>'state' IS DISTINCT FROM 'DONE' THEN RAISE EXCEPTION 'stage finish failed'; END IF;
 IF public.evidence_operation('lookup',jsonb_build_object('op_key','STAGE:'||k)) ? 'token' THEN RAISE EXCEPTION 'lookup exposes token'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
\echo SYNTHETIC_JOURNAL_SQL_PASS
