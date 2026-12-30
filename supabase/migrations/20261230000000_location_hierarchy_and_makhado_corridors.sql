insert into public.provinces(code,name)
values ('LP','Limpopo')
on conflict(code) do update set name=excluded.name;

insert into public.districts(code,province_code,name,district_type)
values
  ('DC47','LP','Sekhukhune','district'),
  ('DC35','LP','Capricorn','district'),
  ('DC33','LP','Mopani','district'),
  ('DC34','LP','Vhembe','district'),
  ('DC36','LP','Waterberg','district')
on conflict(code) do update
set province_code=excluded.province_code,
    name=excluded.name,
    district_type=excluded.district_type;

insert into public.local_municipalities(district_code,name)
values
  ('DC47','Makhuduthamaga'),('DC47','Fetakgomo Tubatse'),('DC47','Elias Motsoaledi'),('DC47','Ephraim Mogale'),
  ('DC35','Polokwane'),('DC35','Lepelle-Nkumpi'),('DC35','Molemole'),('DC35','Blouberg'),
  ('DC33','Greater Tzaneen'),('DC33','Ba-Phalaborwa'),('DC33','Greater Giyani'),('DC33','Greater Letaba'),('DC33','Maruleng'),
  ('DC34','Thulamela'),('DC34','Makhado'),('DC34','Musina'),('DC34','Collins Chabane'),
  ('DC36','Mogalakwena'),('DC36','Lephalale'),('DC36','Modimolle-Mookgophong'),('DC36','Bela-Bela'),('DC36','Thabazimbi')
on conflict(district_code,name) do nothing;

insert into public.towns(district_code,municipality_id,province_code,name,latitude,longitude,is_active_launch_corridor)
select location.district_code, lm.id, 'LP', town_name, null, null, false
from (
  values
    ('DC47','Makhuduthamaga','Jane Furse'),('DC47','Makhuduthamaga','Schoonoord'),('DC47','Makhuduthamaga','Nebo'),('DC47','Makhuduthamaga','Madibong'),('DC47','Makhuduthamaga','Ga-Moripane'),
    ('DC47','Fetakgomo Tubatse','Burgersfort'),('DC47','Fetakgomo Tubatse','Steelpoort'),('DC47','Fetakgomo Tubatse','Ohrigstad'),('DC47','Fetakgomo Tubatse','Apel'),('DC47','Fetakgomo Tubatse','Atok'),
    ('DC47','Elias Motsoaledi','Groblersdal'),('DC47','Elias Motsoaledi','Dennilton'),('DC47','Elias Motsoaledi','Motetema'),('DC47','Elias Motsoaledi','Hlogotlou'),('DC47','Elias Motsoaledi','Roossenekal'),('DC47','Elias Motsoaledi','Tafelkop'),
    ('DC47','Ephraim Mogale','Marble Hall'),
    ('DC35','Polokwane','Polokwane'),('DC35','Polokwane','Seshego'),('DC35','Polokwane','Mankweng'),('DC35','Polokwane','Sebayeng'),('DC35','Polokwane','Ga-Maja'),('DC35','Polokwane','Ga-Chuene'),
    ('DC35','Lepelle-Nkumpi','Lebowakgomo'),('DC35','Lepelle-Nkumpi','Zebediela'),('DC35','Molemole','Mogwadi'),('DC35','Molemole','Morebeng'),('DC35','Molemole','Botlokwa'),('DC35','Blouberg','Senwabarwana'),('DC35','Blouberg','Alldays'),
    ('DC33','Greater Tzaneen','Tzaneen'),('DC33','Greater Tzaneen','Nkowankowa'),('DC33','Greater Tzaneen','Lenyenye'),('DC33','Greater Tzaneen','Haenertsburg'),('DC33','Greater Tzaneen','Letsitele'),
    ('DC33','Ba-Phalaborwa','Phalaborwa'),('DC33','Ba-Phalaborwa','Namakgale'),('DC33','Ba-Phalaborwa','Lulekani'),('DC33','Greater Giyani','Giyani'),('DC33','Greater Letaba','Modjadjiskloof'),('DC33','Greater Letaba','Ga-Kgapane'),('DC33','Maruleng','Hoedspruit'),
    ('DC34','Thulamela','Thohoyandou'),('DC34','Thulamela','Sibasa'),('DC34','Thulamela','Shayandima'),('DC34','Thulamela','Makwarela'),('DC34','Thulamela','Muledane'),
    ('DC34','Makhado','Makhado'),('DC34','Makhado','Elim'),('DC34','Makhado','Waterval'),('DC34','Makhado','Dzanani'),('DC34','Makhado','Levubu'),('DC34','Makhado','Tshikota'),
    ('DC34','Musina','Musina'),('DC34','Musina','Beitbridge'),('DC34','Collins Chabane','Malamulele'),('DC34','Collins Chabane','Saselamani'),('DC34','Collins Chabane','Vuwani'),
    ('DC36','Mogalakwena','Mokopane'),('DC36','Mogalakwena','Mahwelereng'),('DC36','Lephalale','Lephalale'),('DC36','Lephalale','Onverwacht'),('DC36','Lephalale','Marapong'),
    ('DC36','Modimolle-Mookgophong','Modimolle'),('DC36','Modimolle-Mookgophong','Mookgophong'),('DC36','Modimolle-Mookgophong','Vaalwater'),('DC36','Bela-Bela','Bela-Bela'),('DC36','Thabazimbi','Thabazimbi'),('DC36','Thabazimbi','Northam')
) as location(district_code,municipality_name,town_name)
join public.local_municipalities lm
  on lm.district_code=location.district_code
 and lm.name=location.municipality_name
on conflict(province_code,name) do update
set municipality_id=excluded.municipality_id,
    district_code=excluded.district_code;

insert into public.corridors(town_id,name,is_verified,is_custom_submission)
select town.id,corridor_name,false,false
from (
  values
    ('Makhado','Makhado Park'),('Makhado','New Town'),('Makhado','Tycoon'),
    ('Makhado','Old Town'),('Makhado','Tshikota'),('Makhado','Industrial area')
) as proposed(town_name,corridor_name)
join public.towns town
  on town.name=proposed.town_name
where town.province_code='LP'
on conflict(town_id,name) do nothing;
