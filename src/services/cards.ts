// A "card" is either a Google restaurant ('place:<google id>') or a built-in
// dish id. The database stores the two in separate columns (restaurant_id /
// dish_id); these helpers convert between the app id and those columns.
// Pure, so it can be unit tested.
import type { Restaurant } from '@/services/places';

export const PLACE_CARD_PREFIX = 'place:';

export type CardColumns = { restaurant_id: string | null; dish_id: string | null };

export function cardColumns(cardId: string): CardColumns {
  return cardId.startsWith(PLACE_CARD_PREFIX)
    ? { restaurant_id: cardId.slice(PLACE_CARD_PREFIX.length), dish_id: null }
    : { restaurant_id: null, dish_id: cardId };
}

export const roomSwipeClientId = (roomId: string, cardId: string) => `room:${roomId}:${cardId}`;

// ---------------------------------------------------------- restaurant rows
export type RestaurantPhotoRow = {
  restaurant_id: string; position: number; photo_name: string; author_name: string | null; author_url: string | null;
};
export type RestaurantRow = {
  id: string; name: string; address: string; latitude: number; longitude: number; category: string;
  rating: number | string | null; review_count: number; price_level: number | null; maps_url: string;
  restaurant_photos?: RestaurantPhotoRow[] | null;
};

export function restaurantToRows(place: Restaurant): { restaurant: Omit<RestaurantRow, 'restaurant_photos'>; photos: RestaurantPhotoRow[] } {
  return {
    restaurant: {
      id: place.id, name: place.name, address: place.address, latitude: place.latitude, longitude: place.longitude,
      category: place.category, rating: place.rating, review_count: place.reviewCount, price_level: place.priceLevel,
      maps_url: place.mapsUrl,
    },
    photos: place.photos.map((photo, position) => ({
      restaurant_id: place.id, position, photo_name: photo.name, author_name: photo.credit, author_url: photo.creditUrl,
    })),
  };
}

// Distance and "open now" depend on the viewer and the moment, so they are not
// stored; a restaurant read back from the database has them unset.
export function rowToRestaurant(row: RestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    latitude: row.latitude,
    longitude: row.longitude,
    rating: row.rating === null ? null : Number(row.rating),
    reviewCount: row.review_count,
    priceLevel: row.price_level,
    mapsUrl: row.maps_url,
    isOpen: null,
    category: row.category,
    distanceKm: 0,
    photos: [...(row.restaurant_photos ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((photo) => ({ name: photo.photo_name, credit: photo.author_name, creditUrl: photo.author_url })),
  };
}
