alter table public.catalog_items
  add column if not exists image_urls text[] not null default '{}'::text[];

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'catalog_items_image_urls_limit_check'
  ) then
    alter table public.catalog_items
      add constraint catalog_items_image_urls_limit_check
      check (cardinality(image_urls) <= 5);
  end if;
end $$;

grant select (image_urls) on public.catalog_items to anon, authenticated;
grant insert (image_urls) on public.catalog_items to authenticated;
grant update (image_urls) on public.catalog_items to authenticated;
