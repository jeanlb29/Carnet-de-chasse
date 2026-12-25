-- Carnet de chasse : base de synchronisation PC / téléphone.
-- À coller une seule fois dans Supabase > SQL Editor > New query, puis "Run".

create table if not exists public.records (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  store      text not null,               -- catches, spots, species, outings, photos
  id         text not null,
  data       jsonb not null,
  updated_at timestamptz not null,        -- date de modification sur l'appareil
  server_ts  timestamptz not null default now(),  -- date d'arrivée sur le serveur (pour la synchro)
  primary key (user_id, store, id)
);

create index if not exists records_user_server_ts on public.records (user_id, server_ts);

create or replace function public.records_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.server_ts := now();
  return new;
end $$;

drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records
  for each row execute function public.records_touch();

-- Chacun ne voit et ne modifie que ses propres données.
alter table public.records enable row level security;

drop policy if exists "records_owner" on public.records;
create policy "records_owner" on public.records
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Photos : stockage privé, un dossier par utilisateur.
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "photos_owner" on storage.objects;
create policy "photos_owner" on storage.objects
  for all to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Droits d'accès via l'API (nécessaires sur les projets récents), puis rechargement de l'API.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.records to authenticated;

-- Petite requête appelée chaque jour par GitHub (.github/workflows/supabase-actif.yml) pour éviter
-- la mise en pause du projet gratuit. Elle renvoie seulement l'heure, aucune donnée du carnet.
create or replace function public.keepalive() returns timestamptz
language sql volatile set search_path = '' as $$ select now() $$;
revoke execute on function public.keepalive() from public;
grant usage on schema public to anon;
grant execute on function public.keepalive() to anon, authenticated;

notify pgrst, 'reload schema';
