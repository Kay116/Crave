import assert from 'node:assert/strict';
import test from 'node:test';
import { dishById } from '@/data/dishes';
import {
  isPlaceDishId, nearbyQuery, placePhotoUrl, restaurantsToDeck, restaurantToDish, toRestaurants,
} from '@/services/places';

const origin = { latitude: 40.7128, longitude: -74.006 };

const googlePlace = (id: string, latitude: number, photos = 2) => ({
  id,
  displayName: { text: `Place ${id}` },
  formattedAddress: '1 Main St',
  location: { latitude, longitude: -74.006 },
  rating: 4.6,
  userRatingCount: 1203,
  priceLevel: 'PRICE_LEVEL_MODERATE',
  googleMapsUri: `https://maps.google.com/?cid=${id}`,
  currentOpeningHours: { openNow: true },
  primaryTypeDisplayName: { text: 'Thai Restaurant' },
  photos: Array.from({ length: photos }, (_, i) => ({
    name: `places/${id}/photos/p${i}`,
    authorAttributions: [{ displayName: `Author ${i}`, uri: `https://maps.google.com/contrib/${i}` }],
  })),
});

test('nearbyQuery builds a cuisine-aware restaurant search', () => {
  assert.equal(nearbyQuery([]), 'restaurant');
  assert.equal(nearbyQuery(['Thai']), 'Thai restaurant');
  assert.equal(nearbyQuery(['Thai', 'Korean', 'Indian', 'Mexican']), 'Thai or Korean or Indian restaurant');
});

test('placePhotoUrl points at the Places photo media endpoint', () => {
  assert.equal(
    placePhotoUrl('places/abc/photos/xyz', 'k e y', 800),
    'https://places.googleapis.com/v1/places/abc/photos/xyz/media?maxWidthPx=800&key=k%20e%20y',
  );
});

test('toRestaurants keeps photo references, drops far places and sorts by distance', () => {
  const places = toRestaurants([
    googlePlace('far', 41.2),        // ~54 km away
    googlePlace('near', 40.715),
    googlePlace('nearest', 40.7129, 6),
    { id: 'broken' },                // missing name/location
  ], origin, 5);
  assert.deepEqual(places.map((p) => p.id), ['nearest', 'near']);
  assert.equal(places[0].photos.length, 4, 'photos are capped per place');
  assert.deepEqual(places[0].photos[0], { name: 'places/nearest/photos/p0', credit: 'Author 0', creditUrl: 'https://maps.google.com/contrib/0' });
  assert.equal(places[0].priceLevel, 2);
});

test('restaurantToDish turns a restaurant into a swipeable card', () => {
  const [place] = toRestaurants([googlePlace('abc', 40.715)], origin, 5);
  const dish = restaurantToDish(place, 'KEY');
  assert.equal(dish.id, 'place:abc');
  assert.ok(isPlaceDishId(dish.id));
  assert.equal(dish.name, 'Place abc');
  assert.equal(dish.cuisine, 'Thai', 'cuisine is inferred from the Google category');
  assert.equal(dish.images.length, 2);
  assert.match(dish.images[0].url, /places\/abc\/photos\/p0\/media\?maxWidthPx=1200&key=KEY$/);
  assert.equal(dish.images[0].sourceName, 'Google Maps');
  assert.equal(dish.images[0].photographer, 'Author 0');
  assert.equal(dish.image, dish.images[0].url);
  assert.equal(dish.restaurant?.mapsUrl, 'https://maps.google.com/?cid=abc');
  assert.match(dish.description, /Thai Restaurant · ★ 4\.6/);
});

test('restaurantsToDeck registers cards so they can be looked up by id', () => {
  const places = toRestaurants([googlePlace('reg1', 40.714)], origin, 5);
  const [dish] = restaurantsToDeck(places);
  assert.equal(dishById.get('place:reg1'), dish);
});
