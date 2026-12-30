create table if not exists public.provinces (
  code text primary key,
  name text not null unique
);

create table if not exists public.districts (
  code text primary key,
  province_code text not null references public.provinces(code),
  name text not null,
  district_type text not null check (district_type in ('metropolitan', 'district')),
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  unique(province_code, name)
);

create table if not exists public.local_municipalities (
  id uuid primary key default gen_random_uuid(),
  district_code text not null references public.districts(code),
  name text not null,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  unique(district_code, name)
);

create table if not exists public.towns (
  id uuid primary key default gen_random_uuid(),
  district_code text references public.districts(code),
  municipality_id uuid references public.local_municipalities(id),
  province_code text not null references public.provinces(code),
  name text not null,
  latitude double precision,
  longitude double precision,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  is_active_launch_corridor boolean not null default false,
  unique(province_code, name)
);

create table if not exists public.corridors (
  id uuid primary key default gen_random_uuid(),
  town_id uuid not null references public.towns(id) on delete cascade,
  name text not null,
  latitude double precision,
  longitude double precision,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  unique(town_id, name)
);

create table if not exists public.shopping_centres (
  id uuid primary key default gen_random_uuid(),
  town_id uuid not null references public.towns(id) on delete cascade,
  name text not null,
  latitude double precision,
  longitude double precision,
  is_verified boolean not null default true,
  is_custom_submission boolean not null default false,
  submitted_by_vendor_id uuid null,
  unique(town_id, name)
);

alter table public.towns add column if not exists is_verified boolean not null default true;
alter table public.towns add column if not exists is_custom_submission boolean not null default false;
alter table public.towns add column if not exists submitted_by_vendor_id uuid null;
alter table public.corridors add column if not exists is_verified boolean not null default true;
alter table public.corridors add column if not exists is_custom_submission boolean not null default false;
alter table public.corridors add column if not exists submitted_by_vendor_id uuid null;
alter table public.shopping_centres add column if not exists is_verified boolean not null default true;
alter table public.shopping_centres add column if not exists is_custom_submission boolean not null default false;
alter table public.shopping_centres add column if not exists submitted_by_vendor_id uuid null;

insert into public.provinces(code,name) values
 ('GP','Gauteng'),('LP','Limpopo'),('WC','Western Cape'),('KZN','KwaZulu-Natal'),
 ('EC','Eastern Cape'),('MP','Mpumalanga'),('NW','North West'),('FS','Free State'),
 ('NC','Northern Cape')
on conflict(code) do update set name=excluded.name;

insert into public.districts(code,province_code,name,district_type) values
 ('JHB','GP','City of Johannesburg','metropolitan'),('TSH','GP','City of Tshwane','metropolitan'),('EKU','GP','City of Ekurhuleni','metropolitan'),
 ('DC42','GP','Sedibeng','district'),('DC48','GP','West Rand','district'),
 ('DC47','LP','Sekhukhune','district'),('DC35','LP','Capricorn','district'),('DC33','LP','Mopani','district'),('DC34','LP','Vhembe','district'),('DC36','LP','Waterberg','district'),
 ('CPT','WC','City of Cape Town','metropolitan'),('DC1','WC','West Coast','district'),('DC2','WC','Cape Winelands','district'),('DC3','WC','Overberg','district'),('DC4','WC','Garden Route','district'),('DC5','WC','Central Karoo','district'),
 ('ETH','KZN','eThekwini','metropolitan'),('DC21','KZN','Ugu','district'),('DC22','KZN','uMgungundlovu','district'),('DC23','KZN','uThukela','district'),('DC24','KZN','uMzinyathi','district'),('DC25','KZN','Amajuba','district'),('DC26','KZN','Zululand','district'),('DC27','KZN','uMkhanyakude','district'),('DC28','KZN','King Cetshwayo','district'),('DC29','KZN','iLembe','district'),('DC43','KZN','Harry Gwala','district'),
 ('NMA','EC','Nelson Mandela Bay','metropolitan'),('BUF','EC','Buffalo City','metropolitan'),('DC10','EC','Sarah Baartman','district'),('DC12','EC','Amathole','district'),('DC13','EC','Chris Hani','district'),('DC14','EC','Joe Gqabi','district'),('DC15','EC','OR Tambo','district'),('DC44','EC','Alfred Nzo','district'),
 ('DC30','MP','Gert Sibande','district'),('DC31','MP','Nkangala','district'),('DC32','MP','Ehlanzeni','district'),
 ('DC37','NW','Bojanala Platinum','district'),('DC38','NW','Ngaka Modiri Molema','district'),('DC39','NW','Dr Ruth Segomotsi Mompati','district'),('DC40','NW','Dr Kenneth Kaunda','district'),
 ('MAN','FS','Mangaung','metropolitan'),('DC16','FS','Xhariep','district'),('DC18','FS','Lejweleputswa','district'),('DC19','FS','Thabo Mofutsanyana','district'),('DC20','FS','Fezile Dabi','district'),
 ('DC6','NC','Namakwa','district'),('DC7','NC','Pixley ka Seme','district'),('DC8','NC','ZF Mgcawu','district'),('DC9','NC','Frances Baard','district'),('DC45','NC','John Taolo Gaetsewe','district')
on conflict(code) do update set province_code=excluded.province_code,name=excluded.name,district_type=excluded.district_type;

insert into public.local_municipalities(district_code,name) values
 ('DC47','Elias Motsoaledi'),('DC47','Ephraim Mogale'),('DC47','Fetakgomo Tubatse'),('DC47','Makhuduthamaga'),
 ('DC35','Polokwane'),('DC35','Lepelle-Nkumpi'),('DC35','Blouberg'),('DC35','Molemole'),
 ('DC33','Ba-Phalaborwa'),('DC33','Greater Giyani'),('DC33','Greater Letaba'),('DC33','Greater Tzaneen'),('DC33','Maruleng'),
 ('DC34','Thulamela'),('DC34','Makhado'),('DC34','Musina'),('DC34','Collins Chabane'),
 ('DC36','Bela-Bela'),('DC36','Lephalale'),('DC36','Modimolle-Mookgophong'),('DC36','Mogalakwena'),('DC36','Thabazimbi')
on conflict(district_code,name) do nothing;

insert into public.towns(district_code,municipality_id,province_code,name,latitude,longitude,is_active_launch_corridor) values
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Elias Motsoaledi'),'LP','Groblersdal',-25.1680,29.3940,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Elias Motsoaledi'),'LP','Dennilton',-25.1830,29.3000,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Elias Motsoaledi'),'LP','Roossenekal',-24.9200,29.8700,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Elias Motsoaledi'),'LP','Motetema',-25.1600,29.2600,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Elias Motsoaledi'),'LP','Hlogotlou',-24.9900,29.5200,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Elias Motsoaledi'),'LP','Monsterlus',-24.9800,29.6200,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Elias Motsoaledi'),'LP','Tafelkop',-24.9100,29.5600,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Ephraim Mogale'),'LP','Marble Hall',-24.9667,29.2900,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Fetakgomo Tubatse'),'LP','Burgersfort',-24.6680,30.3280,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Fetakgomo Tubatse'),'LP','Steelpoort',-24.7330,30.1500,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Fetakgomo Tubatse'),'LP','Ohrigstad',-24.7440,30.5600,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Fetakgomo Tubatse'),'LP','Apel',-24.4300,29.8300,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Fetakgomo Tubatse'),'LP','Atok',-24.2800,30.0300,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Fetakgomo Tubatse'),'LP','Praktiseer',-24.6400,30.2400,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Fetakgomo Tubatse'),'LP','Penge',-24.4000,30.3000,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Jane Furse',-24.7603,29.8697,true),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Phokwane',-24.7700,29.8300,true),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Schoonoord',-24.6700,30.0300,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Nebo',-24.7800,29.7300,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Madibong',-24.7200,29.8800,true),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Ga-Moripane',-24.7400,29.8500,true),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Glen Cowie',-24.8200,29.7600,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Ga-Masemola',-24.6000,29.7200,false),
 ('DC47',(select id from public.local_municipalities where district_code='DC47' and name='Makhuduthamaga'),'LP','Nchabeleng',-24.5700,29.7900,false),
 ('DC35',(select id from public.local_municipalities where district_code='DC35' and name='Polokwane'),'LP','Polokwane',-23.9045,29.4689,false),
 ('DC35',(select id from public.local_municipalities where district_code='DC35' and name='Polokwane'),'LP','Mankweng',-23.8700,29.7300,false),
 ('DC35',(select id from public.local_municipalities where district_code='DC35' and name='Polokwane'),'LP','Seshego',-23.8500,29.3900,false),
 ('DC35',(select id from public.local_municipalities where district_code='DC35' and name='Lepelle-Nkumpi'),'LP','Lebowakgomo',-23.8330,29.7330,false),
 ('DC35',(select id from public.local_municipalities where district_code='DC35' and name='Blouberg'),'LP','Senwabarwana',-23.2700,29.1300,false),
 ('DC33',(select id from public.local_municipalities where district_code='DC33' and name='Greater Tzaneen'),'LP','Tzaneen',-23.8330,30.1630,false),
 ('DC34',(select id from public.local_municipalities where district_code='DC34' and name='Thulamela'),'LP','Thohoyandou',-22.9450,30.4840,false),
 ('DC34',(select id from public.local_municipalities where district_code='DC34' and name='Makhado'),'LP','Makhado',-23.0439,29.9040,false),
 ('DC34',(select id from public.local_municipalities where district_code='DC34' and name='Makhado'),'LP','Waterval',-23.0000,29.9000,false),
 ('DC34',(select id from public.local_municipalities where district_code='DC34' and name='Musina'),'LP','Musina',-22.3480,30.0400,false),
 ('DC36',(select id from public.local_municipalities where district_code='DC36' and name='Mogalakwena'),'LP','Mokopane',-24.1850,29.0090,false)
on conflict(province_code,name) do update set district_code=excluded.district_code,municipality_id=excluded.municipality_id,latitude=excluded.latitude,longitude=excluded.longitude,is_active_launch_corridor=excluded.is_active_launch_corridor;

insert into public.shopping_centres(town_id,name) values
 ((select id from public.towns where province_code='LP' and name='Groblersdal'),'Groblersdal Mall'),
 ((select id from public.towns where province_code='LP' and name='Groblersdal'),'Bauhinia Centre'),
 ((select id from public.towns where province_code='LP' and name='Groblersdal'),'Pick n Pay Centre'),
 ((select id from public.towns where province_code='LP' and name='Groblersdal'),'Shoprite Centre'),
 ((select id from public.towns where province_code='LP' and name='Marble Hall'),'Marble Hall Mall'),
 ((select id from public.towns where province_code='LP' and name='Burgersfort'),'Tubatse Crossing'),
 ((select id from public.towns where province_code='LP' and name='Steelpoort'),'Steelpoort Mall'),
 ((select id from public.towns where province_code='LP' and name='Jane Furse'),'Jane Furse Plaza'),
 ((select id from public.towns where province_code='LP' and name='Jane Furse'),'Jane Furse Crossing'),
 ((select id from public.towns where province_code='LP' and name='Jane Furse'),'Jane Furse Memorial Hospital'),
 ((select id from public.towns where province_code='LP' and name='Jane Furse'),'St Mark''s College'),
 ((select id from public.towns where province_code='LP' and name='Polokwane'),'Mall of the North'),
 ((select id from public.towns where province_code='LP' and name='Polokwane'),'Savannah Mall'),
 ((select id from public.towns where province_code='LP' and name='Polokwane'),'Limpopo Mall'),
 ((select id from public.towns where province_code='LP' and name='Lebowakgomo'),'Lebowakgomo Mall'),
 ((select id from public.towns where province_code='LP' and name='Tzaneen'),'Tzaneen Lifestyle Centre'),
 ((select id from public.towns where province_code='LP' and name='Tzaneen'),'Tzaneen Crossing'),
 ((select id from public.towns where province_code='LP' and name='Thohoyandou'),'Thavhani Mall'),
 ((select id from public.towns where province_code='LP' and name='Thohoyandou'),'Venda Plaza'),
 ((select id from public.towns where province_code='LP' and name='Makhado'),'Makhado Crossing'),
 ((select id from public.towns where province_code='LP' and name='Musina'),'Musina Mall')
on conflict(town_id,name) do nothing;

update public.towns set is_active_launch_corridor=true
where province_code='LP' and name in ('Jane Furse','Madibong','Ga-Moripane');
