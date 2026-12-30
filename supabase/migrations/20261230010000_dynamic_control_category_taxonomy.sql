create table if not exists public.marketplace_categories (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.marketplace_categories(id) on delete restrict,
  slug text not null unique,
  name text not null,
  description text,
  cover_path text,
  sort_order integer not null default 0,
  status text not null default 'draft' check (status in ('draft','approved','active','inactive')),
  is_department boolean not null default false,
  requires_verification boolean not null default false,
  min_age_check boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_settings (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  scope text not null default 'global' check (scope in ('global','region','corridor')),
  scope_id uuid,
  value_json jsonb not null,
  value_type text not null,
  setting_group text not null,
  description text,
  is_public boolean not null default true,
  version integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique(key,scope,scope_id)
);

create table if not exists public.feature_flags (
  id uuid primary key default gen_random_uuid(),
  flag_key text not null,
  enabled boolean not null default false,
  scope text not null default 'global' check (scope in ('global','region','corridor','role','allowlist')),
  scope_targets text[] not null default '{}'::text[],
  rollout_percent integer not null default 100 check (rollout_percent between 0 and 100),
  description text,
  is_kill_switch boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique(flag_key,scope)
);

create table if not exists public.ui_translations (
  id uuid primary key default gen_random_uuid(),
  locale text not null check (locale in ('en','nso','zu','xh','af')),
  namespace text not null,
  key text not null,
  value text not null,
  status text not null default 'draft' check (status in ('draft','published')),
  is_legal_or_financial boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique(locale,namespace,key)
);

create table if not exists public.control_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  table_name text not null,
  record_id text,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

alter table public.catalog_items
  add column if not exists department_id uuid references public.marketplace_categories(id) on delete set null;

alter table public.marketplace_categories enable row level security;
alter table public.platform_settings enable row level security;
alter table public.feature_flags enable row level security;
alter table public.ui_translations enable row level security;
alter table public.control_audit enable row level security;

drop policy if exists marketplace_categories_public_read on public.marketplace_categories;
create policy marketplace_categories_public_read on public.marketplace_categories
  for select to anon, authenticated
  using (status = 'active');

drop policy if exists platform_settings_public_read on public.platform_settings;
create policy platform_settings_public_read on public.platform_settings
  for select to anon, authenticated
  using (is_public = true);

drop policy if exists feature_flags_public_read on public.feature_flags;
create policy feature_flags_public_read on public.feature_flags
  for select to anon, authenticated
  using (enabled = true);

drop policy if exists ui_translations_public_read on public.ui_translations;
create policy ui_translations_public_read on public.ui_translations
  for select to anon, authenticated
  using (status = 'published');

insert into public.marketplace_categories(slug,name,description,cover_path,sort_order,status,requires_verification,min_age_check)
values
  ('kotas','Kotas','Classic and signature kotas','/category-kotas.jpg',10,'active',false,false),
  ('spaza','Spaza','Groceries and everyday essentials','/category-groceries.jpg',20,'active',false,false),
  ('hardware','Hardware','Building materials, tools and supplies','/category-hardware.jpg',30,'active',false,false),
  ('pharmacy','Pharmacy','Pharmacy and healthcare essentials','/category-pharmacy.jpg',40,'active',true,false),
  ('alcohol','Alcohol','Licensed drinks and beverages','/categories/alcohol.jpg',50,'active',true,true),
  ('livestock','Livestock','Verified poultry and livestock','/categories/livestock.jpg',60,'active',true,false),
  ('braai_meat','Braai Meat','Butchery cuts and braai essentials','/categories/braai_meat.jpg',70,'active',false,false),
  ('clothes','Clothes','Clothing, footwear and accessories','/categories/clothes.jpg',80,'active',false,false)
on conflict(slug) do update set
  name=excluded.name,
  description=excluded.description,
  cover_path=excluded.cover_path,
  sort_order=excluded.sort_order,
  status=excluded.status,
  requires_verification=excluded.requires_verification,
  min_age_check=excluded.min_age_check;

insert into public.marketplace_categories(parent_id,slug,name,sort_order,status,is_department)
select parent.id, department.slug, department.name, department.sort_order, 'active', true
from (
  values
    ('kotas','kotas-classic','Classic & Signature Kotas',10),
    ('kotas','kotas-combos','Family & Sharing Combos',20),
    ('kotas','kotas-sides','Sides & Chips',30),
    ('kotas','kotas-drinks','Cold Drinks',40),
    ('spaza','spaza-pantry','Pantry & Dry Goods',10),
    ('spaza','spaza-dairy','Dairy & Fresh',20),
    ('spaza','spaza-bakery','Bakery',30),
    ('spaza','spaza-snacks','Cold Drinks & Snacks',40),
    ('spaza','spaza-household','Household & Cleaning',50),
    ('spaza','spaza-airtime','Airtime & Essentials',60),
    ('hardware','hardware-building','Building Materials & Cement',10),
    ('hardware','hardware-paint','Paint & Supplies',20),
    ('hardware','hardware-electrical','Electrical',30),
    ('hardware','hardware-plumbing','Plumbing',40),
    ('hardware','hardware-tools','Tools & Fasteners',50),
    ('hardware','hardware-garden','Garden & Outdoor',60),
    ('pharmacy','pharmacy-otc','OTC Essentials',10),
    ('pharmacy','pharmacy-first-aid','First Aid',20),
    ('pharmacy','pharmacy-personal','Personal Care & Hygiene',30),
    ('pharmacy','pharmacy-baby','Baby & Wellness',40),
    ('alcohol','alcohol-beer','Beer & Cider',10),
    ('alcohol','alcohol-wine','Wine',20),
    ('alcohol','alcohol-spirits','Spirits',30),
    ('alcohol','alcohol-rtd','Ready-to-Drink',40),
    ('alcohol','alcohol-mixers','Ice & Mixers',50),
    ('livestock','livestock-cattle','Cattle',10),
    ('livestock','livestock-goats','Goats',20),
    ('livestock','livestock-sheep','Sheep',30),
    ('livestock','livestock-poultry','Poultry',40),
    ('livestock','livestock-feed','Feed & Supplies',50),
    ('braai_meat','braai-boerewors','Boerewors & Sausages',10),
    ('braai_meat','braai-beef','Beef & Steak',20),
    ('braai_meat','braai-lamb','Lamb & Mutton',30),
    ('braai_meat','braai-pork','Pork',40),
    ('braai_meat','braai-chicken','Chicken',50),
    ('braai_meat','braai-essentials','Marinades & Charcoal',60),
    ('clothes','clothes-men','Men',10),
    ('clothes','clothes-women','Women',20),
    ('clothes','clothes-kids','Kids & Baby',30),
    ('clothes','clothes-footwear','Footwear & Sneakers',40),
    ('clothes','clothes-workwear','Workwear & School Uniforms',50),
    ('clothes','clothes-accessories','Bags & Accessories',60)
) as department(parent_slug,slug,name,sort_order)
join public.marketplace_categories parent on parent.slug=department.parent_slug
on conflict(slug) do update set
  parent_id=excluded.parent_id,
  name=excluded.name,
  sort_order=excluded.sort_order,
  status=excluded.status,
  is_department=excluded.is_department;

insert into public.platform_settings(key,scope,value_json,value_type,setting_group,description,is_public)
values
  ('buyer_service_fee','global','{"percentage_bps":0,"flat_minor":0,"minimum_basket_minor":5000,"small_basket_flat_minor":100}', 'json','fees','Buyer service fee rules',true),
  ('dispatch_countdown_seconds','global','{"seconds":120}','json','timers','Driver dispatch countdown',true),
  ('vendor_accept_countdown_seconds','global','{"seconds":120}','json','timers','Vendor accept countdown',true),
  ('regional_profit_share_percent','global','{"percent":15,"cycle_months":6}','json','profit_sharing','Regional distributable profit share',false),
  ('support_contact','global','{"whatsapp":"+2783758783","email":"support@getitnow.org.za"}','json','support','Public support contact',true)
on conflict(key,scope,scope_id) do nothing;

insert into public.feature_flags(flag_key,enabled,scope,scope_targets,rollout_percent,description,is_kill_switch)
values
  ('checkout',true,'global','{}',100,'Digital checkout availability',true),
  ('new_customer_signup',true,'global','{}',100,'Customer registration availability',true),
  ('new_store_signup',true,'global','{}',100,'Store registration availability',true),
  ('pwa_install_prompt',true,'global','{}',100,'PWA install prompt',false),
  ('promotional_strip',true,'global','{}',100,'Compact promotional strip',false)
on conflict(flag_key,scope) do nothing;
