import * as Location from 'expo-location';
import type { Coordinates } from '@/services/places';

export class LocationPermissionError extends Error {}

export async function getCurrentCoordinates(): Promise<Coordinates> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new LocationPermissionError('Location access is off.');
  const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { latitude: current.coords.latitude, longitude: current.coords.longitude };
}
