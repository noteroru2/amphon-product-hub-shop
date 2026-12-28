-- Isolated test database with mock active staff and unconstrained fixture tables only.
begin;
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  token uuid;
  summary jsonb;
begin
  insert into public.products(id,sku,price,status,one_managed,one_availability,one_intake_group_id)
    values (a,'TEST-A',500,'published',true,'IN_STOCK','test'),
           (b,'TEST-B',500,'published',true,'IN_STOCK','test');
  insert into public.product_publications(product_id,channel,status) values (a,'website','published'),(b,'website','published');
  insert into public.commerce_listings(id,product_id) values (gen_random_uuid(),a),(gen_random_uuid(),b);
  perform public.hub_set_hold(a,true,null);
  select hub_hold_id into strict token from public.products where id=a;
  assert token is not null;
  update public.products set one_availability='IN_STOCK' where id=a;
  select * into strict summary from public.hub_list_inventory();
  assert summary->>'quantity_reserved'='1' and jsonb_array_length(summary->'hold_units')=2;
  assert (select status from public.commerce_public_listing_v where product_id=a)='reserved';
  assert (select status from public.commerce_public_listing_v where product_id=b)='published';
  begin
    insert into public.commerce_reservations(product_id) values(a);
    raise exception 'checkout not blocked';
  exception when raise_exception then assert sqlerrm='PRODUCT_RESERVED'; end;
  perform public.hub_set_hold(a,false,token);
  assert (select status from public.commerce_public_listing_v where product_id=a)='published';
  perform public.hub_set_hold(a,true,null);
  begin
    perform public.hub_set_hold(a,false,token);
    raise exception 'stale release not blocked';
  exception when raise_exception then assert sqlerrm='HUB_HOLD_CHANGED'; end;
  update public.products set status='sold',one_availability='SOLD' where id=a;
  update public.product_publications set status='ended' where product_id=a;
  assert (select hub_hold_id is null from public.products where id=a);
  assert (select status from public.commerce_public_listing_v where product_id=a)='sold';
  begin
    perform public.hub_set_hold(a,true,null);
    raise exception 'sold hold not blocked';
  exception when raise_exception then assert sqlerrm='PRODUCT_UNAVAILABLE'; end;
  insert into public.commerce_reservations(product_id) values(b);
  begin
    perform public.hub_set_hold(b,true,null);
    raise exception 'checkout overwritten';
  exception when raise_exception then assert sqlerrm='PRODUCT_UNAVAILABLE'; end;
end;
$$;
rollback;
