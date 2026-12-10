\set ON_ERROR_STOP on
-- Synthetic PostgreSQL ONLY. No real Storage server, JWT, customer bytes or secrets.
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE SCHEMA evidence_internal;
GRANT USAGE ON SCHEMA auth,storage,evidence_internal TO anon,authenticated,service_role;
CREATE TABLE auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;
CREATE TABLE public.profiles(id uuid primary key,role text,active boolean);
CREATE TABLE public.trade_evidence(id uuid primary key,status text,permission_confirmed boolean);
CREATE TABLE public.trade_evidence_images(id uuid primary key,evidence_id uuid,storage_path text);
CREATE FUNCTION evidence_internal.live_session() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id::text=auth.jwt()->>'session_id' AND s.user_id=auth.uid() AND (s.not_after IS NULL OR s.not_after>now())) $$;
REVOKE ALL ON FUNCTION evidence_internal.live_session() FROM public,anon;
GRANT EXECUTE ON FUNCTION evidence_internal.live_session() TO authenticated;
-- Stub only to exercise candidate's existing RPC grants, not its actual implementation.
CREATE FUNCTION evidence_internal.source_access(uuid,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION public.evidence_private_access(uuid,text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $$ SELECT evidence_internal.source_access($1,$2) $$;
CREATE FUNCTION public.current_user_role() RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT role FROM public.profiles WHERE id=auth.uid() AND active $$;
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array($1,'/') $$;
-- Model operation labels supplied by Storage. This does not authenticate a real HTTP operation.
CREATE FUNCTION storage.operation() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('test.storage.operation',true) $$;
CREATE FUNCTION storage.allow_only_operation(expected_operation text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(regexp_replace(expected_operation,'^storage[.]',''),'')=regexp_replace(storage.operation(),'^storage[.]',''),false) $$;
CREATE FUNCTION storage.allow_any_operation(expected_operations text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM unnest(expected_operations) x WHERE storage.allow_only_operation(x)) $$;
CREATE TABLE storage.objects(bucket_id text not null,name text not null,primary key(bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,DELETE ON storage.objects TO authenticated;
GRANT SELECT ON storage.objects TO anon;
GRANT SELECT ON public.trade_evidence TO authenticated;
-- Model the three existing production policies, plus an unrelated bucket policy.
CREATE POLICY evidence_storage_admin_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='trade-evidence-private' AND public.current_user_role() IN ('owner','admin') AND EXISTS(SELECT 1 FROM public.trade_evidence e WHERE e.id::text=(storage.foldername(name))[1]));
CREATE POLICY evidence_storage_admin_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='trade-evidence-private' AND public.current_user_role() IN ('owner','admin') AND EXISTS(SELECT 1 FROM public.trade_evidence e WHERE e.id::text=(storage.foldername(name))[1]));
CREATE POLICY evidence_storage_admin_delete ON storage.objects FOR DELETE TO authenticated USING(bucket_id='trade-evidence-private' AND public.current_user_role() IN ('owner','admin') AND EXISTS(SELECT 1 FROM public.trade_evidence e WHERE e.id::text=(storage.foldername(name))[1]));
CREATE POLICY other_bucket_read ON storage.objects FOR SELECT TO authenticated,anon USING(bucket_id='unrelated');
-- Broad anon permission deliberately tests the restrictive boundary.
CREATE POLICY test_legacy_anon_read ON storage.objects FOR SELECT TO anon USING(true);
INSERT INTO public.profiles VALUES
 ('00000000-0000-4000-8000-000000000001','owner',true),
 ('00000000-0000-4000-8000-000000000002','admin',true),
 ('00000000-0000-4000-8000-000000000003','staff',true);
INSERT INTO auth.sessions VALUES
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',null),
 ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000002',null),
 ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000003',null),
 ('00000000-0000-4000-8000-000000000014','00000000-0000-4000-8000-000000000001',now()-interval '1 minute');
INSERT INTO public.trade_evidence VALUES
 ('00000000-0000-4000-8000-000000000021','APPROVED',true),
 ('00000000-0000-4000-8000-000000000022','APPROVED',false),
 ('00000000-0000-4000-8000-000000000023','ARCHIVED',true);
INSERT INTO public.trade_evidence_images VALUES
 ('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000021/approved.jpg'),
 ('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000022/revoked.jpg'),
 ('00000000-0000-4000-8000-000000000033','00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000023/archived.jpg');
INSERT INTO storage.objects VALUES
 ('trade-evidence-private','00000000-0000-4000-8000-000000000021/approved.jpg'),
 ('trade-evidence-private','00000000-0000-4000-8000-000000000022/revoked.jpg'),
 ('trade-evidence-private','00000000-0000-4000-8000-000000000023/archived.jpg'),
 ('trade-evidence-private','00000000-0000-4000-8000-000000000021/unregistered.jpg'),
 ('unrelated','other.jpg');
\ir ../../release-candidates/evidence_storage_consent_cutover.sql
CREATE FUNCTION public.lab_count(wanted integer) RETURNS void LANGUAGE plpgsql SECURITY INVOKER AS $$ BEGIN IF (SELECT count(*) FROM storage.objects WHERE bucket_id='trade-evidence-private')<>wanted THEN RAISE EXCEPTION 'private row count expected %',wanted; END IF; END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000011',true);
SELECT set_config('test.storage.operation','storage.object.get_authenticated',true);
SELECT public.lab_count(1);
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%/approved.jpg') THEN RAISE EXCEPTION 'approved missing'; END IF; END $$;
SELECT set_config('test.storage.operation','object.sign',true);
SELECT public.lab_count(0);
SELECT set_config('test.storage.operation','',true);
SELECT public.lab_count(0);
SELECT set_config('test.storage.operation','object.list',true);
SELECT public.lab_count(4);
SELECT set_config('test.storage.operation','object.get_authenticated',true);
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000012',true);
SELECT public.lab_count(1);
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000013',true);
SELECT public.lab_count(0);
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000014',true);
SELECT public.lab_count(0);
SELECT set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000012',true);
SELECT public.lab_count(0);
SELECT set_config('request.jwt.claim.session_id','00000000-0000-4000-8000-000000000011',true);
RESET ROLE;
UPDATE public.trade_evidence SET permission_confirmed=false WHERE id='00000000-0000-4000-8000-000000000021';
SET LOCAL ROLE authenticated;
SELECT public.lab_count(0);
RESET ROLE;
UPDATE public.trade_evidence SET permission_confirmed=true WHERE id='00000000-0000-4000-8000-000000000021';
DELETE FROM auth.sessions WHERE id='00000000-0000-4000-8000-000000000011';
SET LOCAL ROLE authenticated;
SELECT public.lab_count(0);
RESET ROLE;
INSERT INTO auth.sessions VALUES('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',null);
SET LOCAL ROLE authenticated;
SELECT public.lab_count(1);
-- Existing insert/delete behavior (plain SQL only, not Storage HTTP).
INSERT INTO storage.objects VALUES('trade-evidence-private','00000000-0000-4000-8000-000000000021/new.jpg');
SELECT set_config('test.storage.operation','object.delete',true);
DELETE FROM storage.objects WHERE name LIKE '%/new.jpg';
RESET ROLE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE name LIKE '%/new.jpg') THEN RAISE EXCEPTION 'delete failed'; END IF; END $$;
SET LOCAL ROLE anon;
SELECT public.lab_count(0);
DO $$ BEGIN IF (SELECT count(*) FROM storage.objects WHERE bucket_id='unrelated')<>1 THEN RAISE EXCEPTION 'other bucket affected'; END IF; END $$;
RESET ROLE;
ROLLBACK;
\echo SYNTHETIC_STORAGE_RLS_PASS
