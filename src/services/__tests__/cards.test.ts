import assert from 'node:assert/strict';
import test from 'node:test';
import { cardColumns, restaurantToRows, roomSwipeClientId, rowToRestaurant } from '@/services/cards';
import type { Restaurant } from '@/services/places';

const place: Restaurant = {
  id: 'ChIJabc', name: 'Thai Spot', address: '1 Main St', latitude: 40.7, longitude: -74,
  rating: 4.6, reviewCount: 1203, priceLevel: 2, mapsUrl: 'https://maps.google.com/?cid=1',
  isOpen: true, category: 'Thai Restaurant', distanceKm: 0.4,
  photos: [
    { name: 'places/ChIJabc/photos/a', credit: 'Ann', creditUrl: 'https://maps.google.com/contrib/1' },
    { name: 'places/ChIJabc/photos/b', credit: null, creditUrl: null },
  ],
};

test('cardColumns splits a card id into restaurant_id or dish_id', () => {
  assert.deepEqual(cardColumns('place:ChIJabc'), { restaurant_id: 'ChIJabc', dish_id: null });
  assert.deepEqual(cardColumns('hot-honey-pizza'), { restaurant_id: null, dish_id: 'hot-honey-pizza' });
});

test('room swipes get one stable client id per room and card', () => {
  assert.equal(roomSwipeClientId('r1', 'place:x'), 'room:r1:place:x');
});

test('restaurants round-trip through database rows', () => {
  const rows = restaurantToRows(place);
  assert.equal(rows.restaurant.maps_url, place.mapsUrl);
  assert.deepEqual(rows.photos.map((p) => p.position), [0, 1]);
  // The database returns photos unordered and numeric ratings as strings.
  const back = rowToRestaurant({ ...rows.restaurant, rating: '4.6', restaurant_photos: [...rows.photos].reverse() });
  assert.equal(back.rating, 4.6);
  assert.deepEqual(back.photos, place.photos, 'photos come back in their original order');
  assert.equal(back.isOpen, null, 'opening hours are not stored');
  assert.equal(back.distanceKm, 0, 'distance is viewer-specific and not stored');
  assert.deepEqual({ ...back, isOpen: place.isOpen, distanceKm: place.distanceKm }, place);
});
