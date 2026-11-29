-- AMPHON Evidence Publisher: additive private-media auth RPC only.
-- NO storage.objects policy change, NO customer writes, NO Publisher activation.
-- Require an active owner/admin auth.users session. Public access is denied.
CREATE SCHEMA IF NOT EXISTS evidence_internal;
REVOKE ALL ON SCHEMA evidence_internal FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA evidence_internal TO authenticated;

CREATE FUNCTION evidence_internal.live_session()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM auth.sessions s
       WHERE s.user_id=auth.uid()
         AND s.id::text=(auth.jwt()->>'session_id')
         AND (s.not_after IS NULL OR s.not_after > now())
     )
$$;

CREATE FUNCTION evidence_internal.source_access(p_image uuid,p_purpose text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
 e public.trade_evidence;
 i public.trade_evidence_images;
 u public.profiles;
BEGIN
 SELECT * INTO u FROM public.profiles WHERE id=auth.uid();
 IF u.id IS NULL OR NOT u.active OR u.role NOT IN ('owner','admin')
    OR NOT evidence_internal.live_session()
    OR p_purpose NOT IN ('PREVIEW','EXPORT')
 THEN RAISE EXCEPTION 'EVIDENCE_ACCESS_DENIED'; END IF;

 SELECT * INTO i FROM public.trade_evidence_images WHERE id=p_image;
 SELECT * INTO e FROM public.trade_evidence WHERE id=i.evidence_id;
 IF e.id IS NULL OR i.id IS NULL
    OR NOT e.permission_confirmed
    OR e.status='ARCHIVED'
    OR i.storage_path IS NULL
    OR i.storage_path NOT LIKE e.id::text||'/%'
    OR i.storage_path !~ '^[0-9a-f-]{36}/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp)$'
 THEN RAISE EXCEPTION 'EVIDENCE_CONSENT_REVOKED'; END IF;

 IF p_purpose='EXPORT'
    AND (u.role<>'owner' OR e.status<>'APPROVED'
         OR NOT e.privacy_reviewed OR NOT i.approved_for_public
         OR e.approved_at IS NULL)
 THEN RAISE EXCEPTION 'EVIDENCE_EXPORT_REVIEW_REQUIRED'; END IF;

 RETURN jsonb_build_object('storage_path',i.storage_path,
   'version',jsonb_build_array(
     u.id,u.role,u.active,e.id,e.status,e.permission_confirmed,
     e.privacy_reviewed,e.approved_at,i.id,i.approved_for_public,i.storage_path));
END $$;

-- Expose only the audited wrapper in public; the SECURITY DEFINER stays internal.
CREATE FUNCTION public.evidence_private_access(p_image uuid,p_purpose text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER
SET search_path = ''
AS $$
 SELECT evidence_internal.source_access(p_image,p_purpose)
$$;

REVOKE ALL ON FUNCTION evidence_internal.live_session() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION evidence_internal.source_access(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.evidence_private_access(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION evidence_internal.live_session() TO authenticated;
GRANT EXECUTE ON FUNCTION evidence_internal.source_access(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_private_access(uuid,text) TO authenticated;

-- Intentionally no changes to storage.objects and no new default grants.
