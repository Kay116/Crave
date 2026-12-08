import { registerDishes } from '@/data/dishes';
import { Cuisine, Dish } from '@/types';

export type Coordinates = { latitude: number; longitude: number };

type GoogleText = { text?: string };
type GooglePlace = {
  id?: string;
  displayName?: GoogleText;
  formattedAddress?: string;
  location?: Coordinates;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  googleMapsUri?: string;
  currentOpeningHours?: { openNow?: boolean };
  primaryTypeDisplayName?: GoogleText;
  photos?: GooglePhoto[];
};
type GooglePhoto = {
  name?: string;
  authorAttributions?: { displayName?: string; uri?: string }[];
};

// A Google Maps photo of a place. Google's terms require showing the author
// credit wherever the photo is displayed.
// `name` is Google's photo resource name; the image URL is built on the device
// so the API key is never stored in the database with a room.
export type PlacePhoto = { name: string; credit: string | null; creditUrl: string | null };

export type Restaurant = {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  rating: number | null;
  reviewCount: number;
  priceLevel: number | null;
  mapsUrl: string;
  isOpen: boolean | null;
  category: string;
  distanceKm: number;
  photos: PlacePhoto[];
};

export class PlacesConfigurationError extends Error {}
export class PlacesRequestError extends Error {}

const endpoint = 'https://places.googleapis.com/v1/places:searchText';
const fieldMask = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.location',
  'places.rating', 'places.userRatingCount', 'places.priceLevel', 'places.googleMapsUri',
  'places.currentOpeningHours', 'places.primaryTypeDisplayName',
].join(',');

function distanceBetween(a: Coordinates, b: Coordinates) {
  const earthKm = 6371;
  const radians = (value: number) => value * Math.PI / 180;
  const lat = radians(b.latitude - a.latitude);
  const lng = radians(b.longitude - a.longitude);
  const value = Math.sin(lat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(lng / 2) ** 2;
  return earthKm * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function normalizePriceLevel(value?: string) {
  const levels: Record<string, number> = {
    PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2,
    PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4,
  };
  return value && value in levels ? levels[value] : null;
}

// Tolerate the usual env / CI-secret paste mistakes: surrounding quotes, stray
// whitespace, or the "KEY=" prefix pasted into the value.
function cleanKey(value: string | undefined): string {
  return (value ?? '').trim().replace(/^["']|["']$/g, '').replace(/^EXPO_PUBLIC_[A-Z_]+=/, '').trim();
}

const MAX_PHOTOS_PER_PLACE = 4;

export function placePhotoUrl(photoName: string, apiKey: string, maxWidthPx = 1200) {
  return `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=${maxWidthPx}&key=${encodeURIComponent(apiKey)}`;
}

export function placesApiKey(): string | null {
  const apiKey = cleanKey(process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY);
  return apiKey && apiKey !== 'your_google_places_api_key' ? apiKey : null;
}

function readApiKey() {
  const apiKey = placesApiKey();
  if (!apiKey) throw new PlacesConfigurationError('Add a Google Places API key to the .env file, then restart Expo.');
  return apiKey;
}

// Pure mapping from a Places API (New) response to our Restaurant shape, kept
// separate from the network call so it can be unit tested.
export function toRestaurants(places: GooglePlace[] | undefined, origin: Coordinates, radiusKm: number): Restaurant[] {
  return (places ?? []).flatMap((place): Restaurant[] => {
    if (!place.id || !place.displayName?.text || !place.location) return [];
    const photos = (place.photos ?? []).flatMap((photo): PlacePhoto[] => {
      if (!photo.name) return [];
      const author = photo.authorAttributions?.[0];
      return [{ name: photo.name, credit: author?.displayName ?? null, creditUrl: author?.uri ?? null }];
    }).slice(0, MAX_PHOTOS_PER_PLACE);
    return [{
      id: place.id,
      name: place.displayName.text,
      address: place.formattedAddress ?? 'Address unavailable',
      latitude: place.location.latitude,
      longitude: place.location.longitude,
      rating: place.rating ?? null,
      reviewCount: place.userRatingCount ?? 0,
      priceLevel: normalizePriceLevel(place.priceLevel),
      mapsUrl: place.googleMapsUri ?? `https://www.google.com/maps/search/?api=1&query=${place.location.latitude},${place.location.longitude}`,
      isOpen: place.currentOpeningHours?.openNow ?? null,
      category: place.primaryTypeDisplayName?.text ?? 'Restaurant',
      distanceKm: distanceBetween(origin, place.location),
      photos,
    }];
  }).filter((place) => place.distanceKm <= radiusKm).sort((a, b) => a.distanceKm - b.distanceKm);
}

async function searchPlaces(textQuery: string, origin: Coordinates, radiusKm: number, withPhotos: boolean): Promise<Restaurant[]> {
  const apiKey = readApiKey();
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': withPhotos ? `${fieldMask},places.photos` : fieldMask,
    },
    body: JSON.stringify({
      textQuery,
      pageSize: withPhotos ? 20 : 15,
      languageCode: 'en',
      rankPreference: 'DISTANCE',
      locationBias: { circle: { center: origin, radius: Math.min(radiusKm * 1000, 50000) } },
    }),
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null) as { error?: { message?: string; status?: string } } | null;
    const status = details?.error?.status;
    if (response.status === 403 || status === 'PERMISSION_DENIED' || /API key not valid/i.test(details?.error?.message ?? '')) {
      throw new PlacesConfigurationError(
        'The Google Places key was rejected — check it is a valid key with "Places API (New)" enabled and billing on its project. This search is optional; the rest of Crave works without it.',
      );
    }
    throw new PlacesRequestError(details?.error?.message ?? `Restaurant search failed (${response.status}).`);
  }
  const data = await response.json() as { places?: GooglePlace[] };
  return toRestaurants(data.places, origin, radiusKm);
}

export function findRestaurantsForDish(dishName: string, origin: Coordinates, radiusKm = 5): Promise<Restaurant[]> {
  return searchPlaces(`${dishName} restaurant`, origin, radiusKm, false);
}

// The "Near me" deck: real restaurants around the user, each with its Google
// Maps food photos. Places without photos are dropped, since there is nothing
// to swipe on.
export function nearbyQuery(cuisines: string[]) {
  return cuisines.length ? `${cuisines.slice(0, 3).join(' or ')} restaurant` : 'restaurant';
}

export async function findRestaurantsWithPhotos(cuisines: string[], origin: Coordinates, radiusKm = 5): Promise<Restaurant[]> {
  const places = await searchPlaces(nearbyQuery(cuisines), origin, radiusKm, true);
  return places.filter((place) => place.photos.length > 0);
}

const CUISINES: Cuisine[] = [
  'Italian', 'Japanese', 'Mexican', 'Thai', 'American', 'Mediterranean',
  'Indian', 'Korean', 'Chinese', 'Vietnamese', 'Caribbean', 'Middle Eastern',
];

export const PLACE_DISH_PREFIX = 'place:';
export const isPlaceDishId = (id: string) => id.startsWith(PLACE_DISH_PREFIX);

export function formatDistance(km: number) {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

// Turn a Google restaurant into a swipeable card. The card reuses the Dish
// shape so the deck, likes, rooms and group scoring all work unchanged.
export function restaurantToDish(place: Restaurant, apiKey: string): Dish {
  const category = place.category || 'Restaurant';
  const cuisine = CUISINES.find((value) => category.toLowerCase().includes(value.toLowerCase())) ?? 'American';
  const images = place.photos.map((photo) => ({
    url: placePhotoUrl(photo.name, apiKey),
    alt: `Photo from ${place.name}`,
    sourceName: 'Google Maps',
    ...(photo.creditUrl ? { sourceUrl: photo.creditUrl } : {}),
    ...(photo.credit ? { photographer: photo.credit } : {}),
  }));
  const rating = place.rating !== null ? `★ ${place.rating.toFixed(1)} (${place.reviewCount.toLocaleString()})` : null;
  return {
    id: `${PLACE_DISH_PREFIX}${place.id}`,
    name: place.name,
    cuisine,
    description: [category, rating, formatDistance(place.distanceKm), place.isOpen === null ? null : place.isOpen ? 'Open now' : 'Closed now']
      .filter(Boolean).join(' · '),
    images,
    image: images[0]?.url ?? '',
    moods: [], textures: [], mealTypes: [], dietaryTags: [], proteins: [],
    spiceLevel: 0,
    price: Math.min(3, Math.max(1, place.priceLevel ?? 2)),
    time: 0,
    searchTerms: [place.name],
    tags: [category, formatDistance(place.distanceKm), ...(rating ? [rating] : [])].slice(0, 3),
    restaurant: {
      placeId: place.id,
      address: place.address,
      mapsUrl: place.mapsUrl,
      category,
      rating: place.rating,
      reviewCount: place.reviewCount,
      distanceKm: place.distanceKm,
      isOpen: place.isOpen,
    },
  };
}

// Rebuild swipe cards from a stored snapshot of restaurants (a room's deck)
// and make them findable by id across the app.
export function restaurantsToDeck(places: Restaurant[]): Dish[] {
  const apiKey = placesApiKey() ?? '';
  const deck = places.map((place) => restaurantToDish(place, apiKey));
  registerDishes(deck);
  return deck;
}

export function formatPrice(level: number | null) {
  if (level === null) return 'Price unavailable';
  if (level === 0) return 'Free';
  return '$'.repeat(level);
}
