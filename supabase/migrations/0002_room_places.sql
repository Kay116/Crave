-- ===========================================================================
-- Crave — rooms that swipe real Google Maps restaurants
-- ---------------------------------------------------------------------------
-- Idempotent. Run once in the Supabase SQL Editor after 0001. Adds a snapshot
-- of the room's restaurants (name, address, rating, Google photo references)
-- so every member swipes exactly the same cards. Only the room creator can
-- write it, through the existing "Creator updates the room" policy.
-- ===========================================================================
alter table public.craving_rooms
  add column if not exists places jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';
