-- A staff hold belongs to a physical SKU. Never write System stock or payment state.
alter table public.products add column hub_hold_id uuid;

create function private.guard_hub_hold() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
  if (case when tg_op='INSERT' then new.hub_hold_id is not null
           else new.hub_hold_id is distinct from old.hub_hold_id end)
     and current_user <> 'postgres' then
    raise exception 'HUB_HOLD_RPC_REQUIRED';
  end if;
  -- A System reservation may be transient during checkout. Keep both locks independent.
  if new.status in ('sold','returned','cancelled') or new.one_availability='SOLD' then
    new.hub_hold_id := null;
  end if;
  return new;
end;
$$;
create trigger zz_guard_hub_hold before insert or update on public.products
for each row execute function private.guard_hub_hold();

create function public.hub_set_hold(p_id uuid, p_hold boolean, p_expected uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare item public.products%rowtype;
begin
  if auth.uid() is null or not coalesce(public.current_user_active(),false) then
    raise exception 'ACTIVE_STAFF_REQUIRED';
  end if;
  select * into item from public.products where id=p_id for update;
  if not found or p_hold is null or item.hub_hold_id is distinct from p_expected
     or p_hold <> (p_expected is null) then
    raise exception 'HUB_HOLD_CHANGED';
  end if;
  if p_hold and (item.status not in ('published','ready_to_list')
    or (item.one_managed and item.one_availability is distinct from 'IN_STOCK')
    or item.one_availability in ('RESERVED','SOLD')
    or exists(select from public.commerce_reservations where product_id=p_id)) then
    raise exception 'PRODUCT_UNAVAILABLE';
  end if;
  update public.products set hub_hold_id=case when p_hold then gen_random_uuid() end,
    updated_by=auth.uid() where id=p_id;
end;
$$;
alter function public.hub_set_hold(uuid,boolean,uuid) owner to postgres;
revoke all on function public.hub_set_hold(uuid,boolean,uuid) from public,anon;
grant execute on function public.hub_set_hold(uuid,boolean,uuid) to authenticated;

-- Serialize with the staff RPC even for an old cart or a checkout already in flight.
create function private.check_commerce_hold() returns trigger language plpgsql
security definer set search_path = '' as $$
declare held uuid;
begin
  select hub_hold_id into held from public.products where id=new.product_id for update;
  if held is not null then raise exception 'PRODUCT_RESERVED'; end if;
  return new;
end;
$$;
create trigger check_commerce_hold before insert or update of product_id on public.commerce_reservations
for each row execute function private.check_commerce_hold();

create or replace view public.commerce_public_listing_v
with (security_invoker = true)
as
select
  p.id as product_id,
  p.sku,
  p.category as source_category,
  p.subtype as source_subtype,
  p.brand as source_brand,
  p.model as source_model,
  p.title,
  case when p.status='published' and p.hub_hold_id is not null
       then 'reserved' else p.status end as status,
  p.condition_percent,
  p.price,
  p.warranty_until,
  p.defects,
  p.specs,
  p.updated_at as product_updated_at,

  cl.slug,
  cl.seo_title,
  cl.seo_description,
  cl.index_policy,
  cl.merchant_enabled,
  cl.google_product_category,
  cl.gtin,
  cl.mpn,

  c.key as category_key,
  c.name_th as category_name_th,
  c.name_en as category_name_en,
  c.slug as category_slug,

  b.name as catalog_brand_name,
  b.slug as catalog_brand_slug,

  s.name as series_name,
  s.slug as series_slug,

  m.model_name as catalog_model_name,
  m.model_code as catalog_model_code,
  m.slug as catalog_model_slug,

  pp.published_at,
  pp.updated_at as publication_updated_at,

  coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'url', pi.public_url,
          'role', pi.image_role,
          'isCover', pi.is_cover,
          'sortOrder', pi.sort_order,
          'width', pi.width,
          'height', pi.height
        )
        order by pi.is_cover desc, pi.sort_order asc, pi.created_at asc
      )
      from public.product_images pi
      where pi.product_id = p.id
        and pi.public_url is not null
    ),
    '[]'::jsonb
  ) as images,

  c.id as category_id,
  b.id as catalog_brand_id,
  s.id as series_id,
  m.id as catalog_model_id,

  -- SHOP-3 appended columns.
  cl.merchant_item_condition
from public.products p
join public.product_publications pp
  on pp.product_id = p.id
 and pp.channel = 'website'
left join public.commerce_listings cl
  on cl.product_id = p.id
left join public.commerce_categories c
  on c.id = cl.category_id
left join public.commerce_brands b
  on b.id = cl.brand_id
left join public.commerce_series s
  on s.id = cl.series_id
left join public.commerce_models m
  on m.id = cl.model_id
where cl.id is not null
  and (
    (pp.status = 'published' and p.status in ('published','reserved'))
    or (pp.status = 'ended' and p.status = 'sold')
  )
  and p.price is not null
  and p.price > 0;

CREATE OR REPLACE FUNCTION public.hub_list_inventory(p_limit integer DEFAULT 500,p_offset integer DEFAULT 0)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH units AS (
    SELECT p.*,coalesce(p.one_intake_group_id,p.id::text) group_key,
      (p.status NOT IN ('sold','cancelled','returned') AND coalesce(p.one_availability,'IN_STOCK')<>'SOLD') live,
      (SELECT count(*) FROM public.product_images i WHERE i.product_id=p.id) image_count
    FROM public.products p
  ), ranked AS (
    SELECT u.*,
      count(*) FILTER (WHERE live) OVER (PARTITION BY group_key) remaining,
      count(*) FILTER (WHERE live AND (one_availability='RESERVED' OR status='reserved' OR hub_hold_id IS NOT NULL)) OVER (PARTITION BY group_key) reserved_count,
      jsonb_agg(jsonb_build_object('id',id,'sku',sku,'hold',hub_hold_id))
        FILTER (WHERE live AND (hub_hold_id IS NOT NULL OR
          (status IN ('published','ready_to_list') AND
            (one_availability='IN_STOCK' OR (NOT one_managed AND one_availability IS NULL)))))
        OVER (PARTITION BY group_key ORDER BY sku,id ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) hold_units,
      count(*) OVER (PARTITION BY group_key) total,
      row_number() OVER (PARTITION BY group_key ORDER BY live DESC,
        (one_availability='IN_STOCK') DESC NULLS LAST,one_enrichment_started DESC,
        image_count DESC,updated_at DESC,id) rn
    FROM units u
  )
  SELECT (to_jsonb(r)-ARRAY['group_key','live','image_count','remaining','reserved_count','total','rn'])
    || jsonb_build_object('quantity_remaining',r.remaining,'quantity_total',r.total,
       'quantity_reserved',r.reserved_count,
       'product_images',coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.sort_order,i.id)
          FROM public.product_images i WHERE i.product_id=r.id),'[]'::jsonb))
  FROM ranked r WHERE rn=1 AND remaining>0
  ORDER BY r.updated_at DESC,r.id
  LIMIT least(greatest(p_limit,1),500) OFFSET greatest(p_offset,0);
$$;
REVOKE ALL ON FUNCTION public.hub_list_inventory(integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hub_list_inventory(integer,integer) TO authenticated,service_role;
