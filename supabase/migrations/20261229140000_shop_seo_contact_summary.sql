-- Aggregated contact events only. No tokens, customer identifiers or referral URLs.
create or replace function public.shop_seo_contact_summary()
returns table(channel text, clicks bigint, leads bigint, linked bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare today_bkk date := (now() at time zone 'Asia/Bangkok')::date;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and active and role::text in ('owner','admin'))
  then raise exception 'ACCESS_DENIED'; end if;
  return query
    select source_channel::text, sum(click_events)::bigint, sum(owner_confirmed_leads)::bigint,
           sum(clicks_with_sale_reference)::bigint
    from public.commerce_seo_portfolio_contact_source_daily_v
    where site_id = 'shop' and event_day between today_bkk - 29 and today_bkk
    group by 1 order by 2 desc;
end;
$$;
revoke all on function public.shop_seo_contact_summary() from public, anon;
grant execute on function public.shop_seo_contact_summary() to authenticated;
