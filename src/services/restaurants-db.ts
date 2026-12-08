import { dishById } from '@/data/dishes';
import { PLACE_CARD_PREFIX, restaurantToRows } from '@/services/cards';
import type { Restaurant } from '@/services/places';
import { supabase } from '@/services/supabase';

// Columns to select when reading restaurants with their photos.
export const RESTAURANT_SELECT = '*, restaurant_photos(*)';

// Save (or refresh) restaurants in the shared `restaurants` table so swipes,
// favorites and room decks can point at them.
export async function saveRestaurants(places: Restaurant[]): Promise<void> {
  if (!supabase || !places.length) return;
  const rows = places.map(restaurantToRows);
  const { error } = await supabase.from('restaurants').upsert(
    rows.map((row) => ({ ...row.restaurant, updated_at: new Date().toISOString() })),
  );
  if (error) throw error;
  const photos = rows.flatMap((row) => row.photos);
  if (!photos.length) return;
  const { error: photoError } = await supabase.from('restaurant_photos').upsert(photos);
  if (photoError) throw photoError;
}

// Make sure a card's restaurant exists before writing a row that points at it.
// Returns false when the card is a restaurant this device no longer has the
// details for, so the caller can skip the write instead of failing.
export async function ensureCardSaved(cardId: string): Promise<boolean> {
  if (!cardId.startsWith(PLACE_CARD_PREFIX)) return true;
  const restaurant = dishById.get(cardId)?.restaurant;
  if (!restaurant) return false;
  await saveRestaurants([restaurant]);
  return true;
}
