-- V2 DRAFT ONLY. Do not apply. Existing V1 is unchanged.
-- No public view, direct client grant or RPC in this candidate.
-- Review must be written by a future dedicated authenticated-owner RPC which
-- re-reads receipt, current evidence+image+STAGE digest and owner live session.
create table evidence_internal.purchase_publication_reviews_v2 (
 id uuid primary key default gen_random_uuid(),
 public_id text not null unique check(public_id ~ '^[a-f0-9]{32}$'),
 evidence_id uuid not null references public.trade_evidence(id) on delete restrict,
 image_id uuid not null references public.trade_evidence_images(id) on delete restrict,
 stage_operation_id uuid not null references evidence_internal.operations(id) on delete restrict,
 reviewed_by uuid not null references public.profiles(id) on delete restrict,
 reviewed_at timestamptz not null default now(),
 evidence_updated_at timestamptz not null,
 image_storage_path text not null,
 derivative_sha256 text not null check(derivative_sha256 ~ '^[a-f0-9]{64}
 source text not null check(source='OWNER_CHECKED_RECEIPT'),
 goods_received boolean not null check(goods_received),
 payment_confirmed boolean not null check(payment_confirmed),
 not_voided boolean not null check(not_voided),
 visual_privacy_review boolean not null check(visual_privacy_review),
 category text not null check(category='notebook'),
 brand text not null check(brand in ('acer','asus','dell','hp','lenovo','other')),
 province text not null check(province in ('อุบลราชธานี','ขอนแก่น','ชลบุรี','กรุงเทพมหานคร','นครราชสีมา')),
 method text not null check(method in ('STORE','ON_SITE','SHIPPING','CORPORATE_ON_SITE')),
 source_category text not null, source_brand text, source_model text,
 title text not null check(length(title) between 2 and 100),
 specs text not null check(length(specs) between 2 and 180),
 condition text not null default '' check(length(condition)<=120),
 summary text not null check(length(summary) between 2 and 280),
 revoked_at timestamptz,
 check(method<>'STORE' or province='อุบลราชธานี')
);
alter table evidence_internal.purchase_publication_reviews_v2 enable row level security;
revoke all on evidence_internal.purchase_publication_reviews_v2 from public,anon,authenticated,service_role;
-- No broad policy; only a reviewed least-privilege RPC may be added later.
),
 target_base_sha text not null check(target_base_sha ~ '^[a-f0-9]{40}
 source text not null check(source='OWNER_CHECKED_RECEIPT'),
 goods_received boolean not null check(goods_received),
 payment_confirmed boolean not null check(payment_confirmed),
 not_voided boolean not null check(not_voided),
 visual_privacy_review boolean not null check(visual_privacy_review),
 category text not null check(category='notebook'),
 brand text not null check(brand in ('acer','asus','dell','hp','lenovo','other')),
 province text not null check(province in ('อุบลราชธานี','ขอนแก่น','ชลบุรี','กรุงเทพมหานคร','นครราชสีมา')),
 method text not null check(method in ('STORE','ON_SITE','SHIPPING','CORPORATE_ON_SITE')),
 source_category text not null, source_brand text, source_model text,
 title text not null check(length(title) between 2 and 100),
 specs text not null check(length(specs) between 2 and 180),
 condition text not null default '' check(length(condition)<=120),
 summary text not null check(length(summary) between 2 and 280),
 revoked_at timestamptz,
 check(method<>'STORE' or province='อุบลราชธานี')
);
alter table evidence_internal.purchase_publication_reviews_v2 enable row level security;
revoke all on evidence_internal.purchase_publication_reviews_v2 from public,anon,authenticated,service_role;
-- No broad policy; only a reviewed least-privilege RPC may be added later.
),
 target_page_path text not null,
 source text not null check(source='OWNER_CHECKED_RECEIPT'),
 goods_received boolean not null check(goods_received),
 payment_confirmed boolean not null check(payment_confirmed),
 not_voided boolean not null check(not_voided),
 visual_privacy_review boolean not null check(visual_privacy_review),
 category text not null check(category='notebook'),
 brand text not null check(brand in ('acer','asus','dell','hp','lenovo','other')),
 province text not null check(province in ('อุบลราชธานี','ขอนแก่น','ชลบุรี','กรุงเทพมหานคร','นครราชสีมา')),
 method text not null check(method in ('STORE','ON_SITE','SHIPPING','CORPORATE_ON_SITE')),
 source_category text not null, source_brand text, source_model text,
 title text not null check(length(title) between 2 and 100),
 specs text not null check(length(specs) between 2 and 180),
 condition text not null default '' check(length(condition)<=120),
 summary text not null check(length(summary) between 2 and 280),
 revoked_at timestamptz,
 check(method<>'STORE' or province='อุบลราชธานี')
);
alter table evidence_internal.purchase_publication_reviews_v2 enable row level security;
revoke all on evidence_internal.purchase_publication_reviews_v2 from public,anon,authenticated,service_role;
-- No broad policy; only a reviewed least-privilege RPC may be added later.

create unique index purchase_v2_one_active_review on evidence_internal.purchase_publication_reviews_v2(evidence_id,image_id,stage_operation_id) where revoked_at is null;
