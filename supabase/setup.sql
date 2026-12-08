-- ===========================================================================
-- Crave database setup
-- ---------------------------------------------------------------------------
-- Run this whole file once in Supabase → SQL Editor. It is safe to run again.
--
-- WARNING: it removes the tables from older Crave versions (swipe_events,
-- saved_dishes, craving_rooms, room_members, room_swipes) and their data.
-- User accounts (Supabase Auth) are kept.
--
-- How Crave's data fits together
--
--   profiles            one row per user (display name)
--   restaurants         one row per Google Maps place Crave has shown
--   restaurant_photos   that restaurant's Google photos, in order
--   preference_sessions the moods / cuisines a user picked before swiping
--   swipes              every like or pass, solo or inside a room
--   favorites           restaurants (or built-in dishes) a user saved
--   rooms               a group session with a share code
--   room_members        who is in each room
--   room_cards          the cards in each room's deck, in order
--   room_matches (view) per room and card: likes, passes, everyone_liked
--
-- A "card" is either a Google restaurant (restaurant_id) or one of the
-- built-in dishes that ship with the app (dish_id), never both. Every table
-- that holds cards also has a read-only `card_id` column, which is the id the
-- app uses: 'place:<google id>' for restaurants, or the dish id.
-- ===========================================================================

-- ----------------------------------------------------- remove old versions
drop table if exists public.room_swipes cascade;
do $$
begin
  -- The old room_members table had a display_name column; the new one does not.
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'room_members' and column_name = 'display_name') then
    drop table public.room_members cascade;
  end if;
end $$;
drop table if exists public.craving_rooms cascade;
drop table if exists public.swipe_events cascade;
drop table if exists public.saved_dishes cascade;
drop function if exists public.create_craving_room(text, text[], text[], text[], text, boolean);
drop function if exists public.join_craving_room(text, text);
drop function if exists public.room_results(uuid);
drop function if exists public.generate_room_code();
drop function if exists public.is_room_member(uuid, uuid);

-- ================================================================== tables
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Guest',
  created_at timestamptz not null default now()
);

create table if not exists public.restaurants (
  id text primary key,                         -- Google place id
  name text not null,
  address text not null default '',
  latitude double precision not null,
  longitude double precision not null,
  category text not null default 'Restaurant',
  rating numeric(2, 1),
  review_count integer not null default 0,
  price_level smallint check (price_level between 0 and 4),
  maps_url text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.restaurant_photos (
  restaurant_id text not null references public.restaurants(id) on delete cascade,
  position smallint not null,
  photo_name text not null,                    -- Google photo reference
  author_name text,
  author_url text,
  primary key (restaurant_id, position)
);

create table if not exists public.preference_sessions (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  moods text[] not null default '{}',
  cuisines text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null default 'Crave room',
  host_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'swiping', 'completed', 'closed')),
  moods text[] not null default '{}',
  cuisines text[] not null default '{}',
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (room_id, user_id)
);

create table if not exists public.room_cards (
  room_id uuid not null references public.rooms(id) on delete cascade,
  position smallint not null,
  restaurant_id text references public.restaurants(id) on delete cascade,
  dish_id text,
  card_id text generated always as (coalesce('place:' || restaurant_id, dish_id)) stored,
  primary key (room_id, position),
  check (num_nonnulls(restaurant_id, dish_id) = 1)
);

create table if not exists public.swipes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  room_id uuid references public.rooms(id) on delete cascade,   -- null = solo
  restaurant_id text references public.restaurants(id) on delete cascade,
  dish_id text,
  card_id text generated always as (coalesce('place:' || restaurant_id, dish_id)) stored,
  choice text not null check (choice in ('like', 'pass')),
  client_id text not null,                     -- de-duplicates offline retries
  swiped_at timestamptz not null default now(),
  unique (user_id, client_id),
  check (num_nonnulls(restaurant_id, dish_id) = 1)
);

create table if not exists public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  restaurant_id text references public.restaurants(id) on delete cascade,
  dish_id text,
  card_id text generated always as (coalesce('place:' || restaurant_id, dish_id)) stored,
  created_at timestamptz not null default now(),
  unique (user_id, card_id),
  check (num_nonnulls(restaurant_id, dish_id) = 1)
);

create index if not exists preference_sessions_user_date_idx on public.preference_sessions (user_id, created_at desc);
create index if not exists swipes_user_date_idx on public.swipes (user_id, swiped_at desc);
create index if not exists swipes_room_idx on public.swipes (room_id) where room_id is not null;
create index if not exists room_members_user_idx on public.room_members (user_id);
create index if not exists rooms_host_idx on public.rooms (host_id);

-- ============================================================== profiles
-- Every account gets a profile automatically; existing accounts are backfilled.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'Guest'))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

insert into public.profiles (id, display_name)
select u.id, coalesce(nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''), split_part(u.email, '@', 1), 'Guest')
from auth.users u
on conflict (id) do nothing;

-- ================================================================ helpers
create or replace function public.is_room_member(p_room_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.room_members m where m.room_id = p_room_id and m.user_id = auth.uid());
$$;

create or replace function public.new_room_code()
returns text language plpgsql security definer set search_path = public as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_raw bytea;
  v_code text;
begin
  loop
    v_raw := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    v_code := '';
    for v_i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_raw, v_i) % length(v_alphabet)) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.rooms r where r.code = v_code);
  end loop;
  return v_code;
end;
$$;

-- Create a room with its deck. p_cards holds app card ids ('place:<id>' or a
-- dish id); restaurants must already be saved in `restaurants`.
create or replace function public.create_room(
  p_name text, p_cards text[], p_moods text[], p_cuisines text[], p_display_name text, p_expires boolean default false
)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare
  v_room public.rooms;
begin
  if auth.uid() is null then raise exception 'Sign in to create a room'; end if;
  insert into public.profiles (id, display_name) values (auth.uid(), coalesce(nullif(trim(p_display_name), ''), 'Guest'))
  on conflict (id) do update set display_name = excluded.display_name;

  insert into public.rooms (code, name, host_id, moods, cuisines, expires_at)
  values (
    public.new_room_code(),
    coalesce(nullif(trim(p_name), ''), 'Crave room'),
    auth.uid(),
    coalesce(p_moods, '{}'), coalesce(p_cuisines, '{}'),
    case when p_expires then now() + interval '24 hours' end
  )
  returning * into v_room;

  insert into public.room_cards (room_id, position, restaurant_id, dish_id)
  select v_room.id, (c.ord - 1)::smallint,
         case when c.card like 'place:%' then substr(c.card, 7) end,
         case when c.card like 'place:%' then null else c.card end
  from unnest(coalesce(p_cards, '{}')) with ordinality as c(card, ord);

  insert into public.room_members (room_id, user_id) values (v_room.id, auth.uid());
  return v_room;
end;
$$;

create or replace function public.join_room(p_code text, p_display_name text)
returns public.rooms language plpgsql security definer set search_path = public as $$
declare
  v_room public.rooms;
begin
  if auth.uid() is null then raise exception 'Sign in to join a room'; end if;
  select * into v_room from public.rooms r where r.code = upper(trim(p_code));
  if v_room.id is null then raise exception 'That invitation code is not valid'; end if;
  if v_room.status = 'closed' then raise exception 'That room has been closed'; end if;
  if v_room.expires_at is not null and v_room.expires_at < now() then raise exception 'That room has expired'; end if;

  insert into public.profiles (id, display_name) values (auth.uid(), coalesce(nullif(trim(p_display_name), ''), 'Guest'))
  on conflict (id) do nothing;
  insert into public.room_members (room_id, user_id) values (v_room.id, auth.uid())
  on conflict (room_id, user_id) do nothing;
  return v_room;
end;
$$;

-- ============================================================= match view
-- Open this in the Table Editor to see how each room voted (the dashboard sees
-- every vote). Through the app it follows the row-level rules below, so the app
-- uses room_results() instead.
create or replace view public.room_matches with (security_invoker = true) as
select
  c.room_id,
  c.position,
  c.card_id,
  coalesce(r.name, c.dish_id) as card_name,
  count(s.id) filter (where s.choice = 'like')::int as likes,
  count(s.id) filter (where s.choice = 'pass')::int as passes,
  count(distinct s.user_id)::int as voters,
  (select count(*) from public.room_members m where m.room_id = c.room_id)::int as members,
  count(s.id) filter (where s.choice = 'like') = (select count(*) from public.room_members m where m.room_id = c.room_id) as everyone_liked
from public.room_cards c
left join public.restaurants r on r.id = c.restaurant_id
left join public.swipes s on s.room_id = c.room_id and s.card_id = c.card_id
group by c.room_id, c.position, c.card_id, r.name, c.dish_id;

-- Everyone's votes for one room. Members only; individual swipes stay private.
create or replace function public.room_results(p_room_id uuid)
returns table (card_id text, likes integer, passes integer, voters integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_room_member(p_room_id) then raise exception 'Not a member of this room'; end if;
  return query
    select s.card_id,
           count(*) filter (where s.choice = 'like')::int,
           count(*) filter (where s.choice = 'pass')::int,
           count(distinct s.user_id)::int
    from public.swipes s
    where s.room_id = p_room_id
    group by s.card_id;
end;
$$;

revoke all on function public.new_room_code() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.create_room(text, text[], text[], text[], text, boolean) to authenticated;
grant execute on function public.join_room(text, text) to authenticated;
grant execute on function public.room_results(uuid) to authenticated;
grant execute on function public.is_room_member(uuid) to authenticated;

-- ===================================================== row-level security
alter table public.profiles enable row level security;
alter table public.restaurants enable row level security;
alter table public.restaurant_photos enable row level security;
alter table public.preference_sessions enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_cards enable row level security;
alter table public.swipes enable row level security;
alter table public.favorites enable row level security;

do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' and tablename in
    ('profiles', 'restaurants', 'restaurant_photos', 'preference_sessions', 'rooms', 'room_members', 'room_cards', 'swipes', 'favorites')
  loop
    execute format('drop policy if exists %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- profiles: anyone signed in can read names; you edit only your own.
create policy "Read profiles" on public.profiles for select to authenticated using (true);
create policy "Edit own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- restaurants + photos: a shared cache of public Google data. Signed-in users
-- can read and save them (the app saves each restaurant it shows).
create policy "Read restaurants" on public.restaurants for select to authenticated using (true);
create policy "Save restaurants" on public.restaurants for insert to authenticated with check (true);
create policy "Refresh restaurants" on public.restaurants for update to authenticated using (true) with check (true);
create policy "Read restaurant photos" on public.restaurant_photos for select to authenticated using (true);
create policy "Save restaurant photos" on public.restaurant_photos for insert to authenticated with check (true);
create policy "Refresh restaurant photos" on public.restaurant_photos for update to authenticated using (true) with check (true);

-- personal data: each user manages only their own rows.
create policy "Own preference sessions" on public.preference_sessions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Own favorites" on public.favorites for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Read own swipes" on public.swipes for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Add own swipes" on public.swipes for insert to authenticated
  with check (user_id = (select auth.uid()) and (room_id is null or public.is_room_member(room_id)));
create policy "Change own swipes" on public.swipes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (room_id is null or public.is_room_member(room_id)));

-- rooms: members read; only the host changes the room. Rooms are created and
-- joined through create_room / join_room.
create policy "Members read rooms" on public.rooms for select to authenticated using (public.is_room_member(id));
create policy "Host updates room" on public.rooms for update to authenticated
  using (host_id = (select auth.uid())) with check (host_id = (select auth.uid()));
create policy "Members read members" on public.room_members for select to authenticated using (public.is_room_member(room_id));
create policy "Update own membership" on public.room_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Leave room" on public.room_members for delete to authenticated using (user_id = (select auth.uid()));
create policy "Members read cards" on public.room_cards for select to authenticated using (public.is_room_member(room_id));

-- ================================================================ realtime
do $$
declare t text;
begin
  foreach t in array array['rooms', 'room_members', 'swipes'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

notify pgrst, 'reload schema';
