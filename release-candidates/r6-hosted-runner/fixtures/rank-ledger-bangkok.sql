-- Synthetic fixture for the Bangkok-day consistency constraint.
begin;
alter table public.lab_rank_snapshots
  add constraint lab_rank_checked_day_bangkok check (
    checked_on is not null and checked_at is not null
    and checked_on = (checked_at at time zone 'Asia/Bangkok')::date
  );
commit;
