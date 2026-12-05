-- OPTIONAL SOURCE-ONLY cleanup, ONLY before any new review. Never delete or
-- revoke history to make this guard pass. Containment is the default rollback.
begin;
lock table evidence_internal.mapping_review_history_p2,evidence_internal.purchase_publication_reviews_v2 in share row exclusive mode;
do $unused$
begin
 if exists(select 1 from evidence_internal.mapping_review_history_p2)
 or exists(select 1 from evidence_internal.purchase_publication_reviews_v2 where target_base_sha='e570dbe08c04131c251ff0ab5841540fc2dc4ff8')
 or exists(select 1 from evidence_internal.purchase_publication_reviews_v2 where revoked_at is null group by evidence_id,image_id,stage_operation_id having count(*)>1)
 then raise exception 'P2_ROLLBACK_RETAIN_TARGET_INDEX_AND_HISTORY' using errcode='22023';end if;
 if exists(select 1 from evidence_internal.policy where publisher_queue_enabled or cleanup_enabled)
 or exists(select 1 from public.commerce_evidence_page_source_mappings where site_id='amphon' and enabled) then raise exception 'P2_ROLLBACK_NOT_DARK';end if;
end $unused$;
create unique index purchase_v2_one_active_review on evidence_internal.purchase_publication_reviews_v2(evidence_id,image_id,stage_operation_id) where revoked_at is null;
drop index evidence_internal.purchase_v2_one_active_review_per_target;
-- Do not drop private history or downgrade the guarded/closed RPC.
commit;
