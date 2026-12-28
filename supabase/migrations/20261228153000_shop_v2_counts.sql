-- No browser IDs, personal information, URLs or payment tokens.
create table public.shop_daily_counts (
  day date not null,
  event text not null check (event in ('view_item','select_item','add_to_cart','begin_checkout','line_click','login_start','login_success','add_payment_info','checkout_error','payment_cancel','buy_now')),
  device text not null check (device in ('mobile','desktop')),
  rail text not null check (rail in ('CARD','PROMPTPAY','OTHER')),
  hits bigint not null default 1,
  primary key(day,event,device,rail)
);
alter table public.shop_daily_counts enable row level security;
revoke all on public.shop_daily_counts from public,anon,authenticated;
create function public.shop_count_event(kind text,screen text,method text) returns void
language sql security definer set search_path='' as $$
  insert into public.shop_daily_counts as c(day,event,device,rail)
  values ((now() at time zone 'Asia/Bangkok')::date,kind,screen,method)
  on conflict(day,event,device,rail) do update set hits=c.hits+1;
$$;
revoke all on function public.shop_count_event(text,text,text) from public,anon,authenticated;
grant execute on function public.shop_count_event(text,text,text) to service_role;

create function public.shop_conversion_summary() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare first_day date := (now() at time zone 'Asia/Bangkok')::date - 29;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and active and role::text in ('owner','admin'))
 then raise exception 'ACCESS_DENIED'; end if;
 return jsonb_build_object(
 'events', (select coalesce(jsonb_agg(x),'[]'::jsonb) from (
   select event,device,rail,sum(hits) as n from public.shop_daily_counts where day>=first_day group by 1,2,3 order by 1,2,3
 ) x),
 'orders',(select count(*) from public.commerce_orders where created_at >= first_day::timestamp at time zone 'Asia/Bangkok'),
 'paid',(select count(*) from public.commerce_orders where created_at >= first_day::timestamp at time zone 'Asia/Bangkok' and payment_status='PAID' and order_status not in ('CANCELLED','REFUNDED')),
 'value',(select coalesce(sum(total),0) from public.commerce_orders where created_at >= first_day::timestamp at time zone 'Asia/Bangkok' and payment_status='PAID' and order_status not in ('CANCELLED','REFUNDED')),
 'open',(select coalesce(sum(total),0) from public.commerce_orders where created_at >= first_day::timestamp at time zone 'Asia/Bangkok' and order_status='AWAITING_PAYMENT' and payment_status='UNPAID' and reservation_expires_at>now()));
end;
$$;
revoke all on function public.shop_conversion_summary() from public,anon;
grant execute on function public.shop_conversion_summary() to authenticated;
