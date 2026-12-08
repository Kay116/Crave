import { cardColumns, RestaurantRow, rowToRestaurant } from '@/services/cards';
import { restaurantsToDeck } from '@/services/places';
import { ensureCardSaved, RESTAURANT_SELECT } from '@/services/restaurants-db';
import { supabase } from '@/services/supabase';
import { Cuisine, Mood, PreferenceSession, SwipeRecord } from '@/types';

export type CloudHistory = { preferences: PreferenceSession[]; swipes: SwipeRecord[]; likedIds: string[] };

type FavoriteRow = { card_id: string; restaurants: RestaurantRow | null };

export async function loadCloudHistory(userId: string): Promise<CloudHistory> {
  if (!supabase) return { preferences: [], swipes: [], likedIds: [] };
  const [preferences, swipes, favorites] = await Promise.all([
    supabase.from('preference_sessions').select('id,moods,cuisines,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
    supabase.from('swipes').select('client_id,card_id,choice,swiped_at').eq('user_id', userId).is('room_id', null).order('swiped_at', { ascending: false }).limit(500),
    supabase.from('favorites').select(`card_id, restaurants(${RESTAURANT_SELECT})`).eq('user_id', userId),
  ]);
  const error = preferences.error ?? swipes.error ?? favorites.error;
  if (error) throw error;
  const favoriteRows = (favorites.data ?? []) as unknown as FavoriteRow[];
  // Saved restaurants come back with their details so the Likes screen can
  // show them on any device.
  restaurantsToDeck(favoriteRows.flatMap((row) => (row.restaurants ? [rowToRestaurant(row.restaurants)] : [])));
  return {
    preferences: (preferences.data ?? []).map((row) => ({ id: String(row.id), moods: row.moods as Mood[], cuisines: row.cuisines as Cuisine[], createdAt: new Date(row.created_at).getTime() })),
    swipes: (swipes.data ?? []).map((row) => ({ id: row.client_id, dishId: row.card_id, choice: row.choice, at: new Date(row.swiped_at).getTime() } as SwipeRecord)),
    likedIds: favoriteRows.map((row) => row.card_id),
  };
}

export async function savePreference(userId: string, session: PreferenceSession) {
  if (!supabase) return;
  const { error } = await supabase.from('preference_sessions').upsert({ id: session.id, user_id: userId, moods: session.moods, cuisines: session.cuisines, created_at: new Date(session.createdAt).toISOString() });
  if (error) throw error;
}

export async function saveSwipe(userId: string, swipe: SwipeRecord) {
  if (!supabase) return;
  if (!(await ensureCardSaved(swipe.dishId))) return;
  const clientId = swipe.id ?? `${swipe.at}-${swipe.dishId}`;
  const { error } = await supabase.from('swipes').upsert(
    { user_id: userId, room_id: null, ...cardColumns(swipe.dishId), choice: swipe.choice, client_id: clientId, swiped_at: new Date(swipe.at).toISOString() },
    { onConflict: 'user_id,client_id' },
  );
  if (error) throw error;
}

export async function saveLike(userId: string, cardId: string, liked: boolean) {
  if (!supabase) return;
  if (!liked) {
    const { error } = await supabase.from('favorites').delete().eq('user_id', userId).eq('card_id', cardId);
    if (error) throw error;
    return;
  }
  if (!(await ensureCardSaved(cardId))) return;
  const { error } = await supabase.from('favorites').upsert({ user_id: userId, ...cardColumns(cardId) }, { onConflict: 'user_id,card_id', ignoreDuplicates: true });
  if (error) throw error;
}
