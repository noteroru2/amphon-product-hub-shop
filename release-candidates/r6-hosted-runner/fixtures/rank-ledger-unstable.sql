-- Synthetic acceptance fixture for the four Rank statuses.
begin;
alter table public.lab_rank_snapshots
  drop constraint lab_rank_snapshots_status_check,
  drop constraint lab_rank_state_consistency,
  add constraint lab_rank_snapshots_status_check
    check (status in ('PENDING','RANKED','NOT_RANKING_TOP_100','UNSTABLE')),
  add constraint lab_rank_state_consistency check (
    (status in ('PENDING','UNSTABLE') and position is null and serp_date is null and ranking_url is null)
    or (status='NOT_RANKING_TOP_100' and position is null and serp_date is not null and serp_date <= checked_on and ranking_url is null)
    or (status='RANKED' and position is not null and position between 1 and 100 and serp_date is not null and serp_date <= checked_on)
  );
commit;
