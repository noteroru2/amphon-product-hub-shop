-- Synthetic roles, RLS policies and grants. Use only in the disposable runtime lab.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
CREATE ROLE lab_rank_writer NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA public TO lab_rank_writer;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN
ON public.lab_rank_snapshots FROM PUBLIC, lab_anon, lab_authenticated, lab_legacy_writer;
GRANT SELECT,INSERT ON public.lab_rank_snapshots TO lab_rank_writer;
CREATE POLICY lab_rank_writer_select ON public.lab_rank_snapshots
FOR SELECT TO lab_rank_writer USING (site_id='lab-site-01' AND provider_project_id='r6-synthetic-provider-project-01' AND location_id=9001 AND language_code='en' AND device='DESKTOP');
CREATE POLICY lab_rank_writer_insert ON public.lab_rank_snapshots
FOR INSERT TO lab_rank_writer WITH CHECK (site_id='lab-site-01' AND provider_project_id='r6-synthetic-provider-project-01' AND location_id=9001 AND language_code='en' AND device='DESKTOP' AND source='SYNTHETIC_PROVIDER_OBSERVATION' AND checked_on=(clock_timestamp() AT TIME ZONE 'Asia/Bangkok')::date);

DO $guard$
DECLARE
  ledger constant regclass := 'public.lab_rank_snapshots'::regclass;
  deny_role text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=ledger) THEN
    RAISE EXCEPTION 'Rank Ledger RLS is required';
  END IF;
  FOREACH deny_role IN ARRAY ARRAY['lab_legacy_writer','lab_anon','lab_authenticated','lab_gateway']
  LOOP
    IF has_any_column_privilege(deny_role,ledger,'INSERT,UPDATE,REFERENCES')
       OR has_table_privilege(deny_role,ledger,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
       OR pg_has_role(deny_role,'lab_rank_writer','MEMBER') THEN
      RAISE EXCEPTION 'Effective legacy Rank Ledger write privilege remains for %', deny_role;
    END IF;
  END LOOP;
  IF NOT has_table_privilege('lab_legacy_writer',ledger,'SELECT') THEN
    RAISE EXCEPTION 'Existing server-side Reader has lost Rank Ledger SELECT';
  END IF;
END
$guard$;
COMMIT;
