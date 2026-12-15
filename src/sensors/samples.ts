import type { SpeedSample } from '../shared/types.ts';

// Conversion d'une accélération en m/s² vers des g.
export const STANDARD_GRAVITY = 9.80665;
// Un mètre par seconde équivaut à 3,6 kilomètres par heure.
export const MPS_TO_KMH = 3.6;
// Ne pas transformer une ancienne position mise en cache en arrêt soudain.
export const MAX_POSITION_AGE_MS = 2_000;
// Petite tolérance d'horloge, sans accepter des positions réellement futures.
export const MAX_POSITION_FUTURE_MS = 500;
// Écarter les positions trop imprécises, notamment avec une autorisation approximative.
export const MAX_GPS_ACCURACY_METERS = 35;

type Vector = { x: number; y: number; z: number };

function magnitude(vector: Vector | null | undefined): number | null {
  if (!vector || ![vector.x, vector.y, vector.z].every(Number.isFinite)) return null;
  return Math.hypot(vector.x, vector.y, vector.z);
}

/** DeviceMotion utilise les m/s². Ne jamais comparer directement ces valeurs aux seuils en g. */
export function accelerationToG(acceleration: Vector | null, includingGravity?: Vector | null): number | null {
  const linear = magnitude(acceleration);
  if (linear !== null) return linear / STANDARD_GRAVITY;
  const total = magnitude(includingGravity);
  return total === null ? null : Math.abs(total / STANDARD_GRAVITY - 1);
}

/** null/-1 signifient « vitesse inconnue », et surtout pas « véhicule arrêté ». */
export function speedMpsToKmh(speed: number | null | undefined): number | null {
  return typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 ? speed * MPS_TO_KMH : null;
}

export type PositionReading = {
  timestamp: number;
  coords: {
    speed: number | null;
    latitude: number;
    longitude: number;
    accuracy: number | null;
  };
};

/** Normalisation indépendante d'Expo pour tester aussi les erreurs GPS dans Node. */
export function positionToSpeedSample(reading: PositionReading, receivedAt: number): SpeedSample | null {
  const { timestamp: at, coords } = reading;
  const speedKmh = speedMpsToKmh(coords.speed);
  if (speedKmh === null || !Number.isFinite(speedKmh) || !Number.isFinite(at) || !Number.isFinite(receivedAt)
    || receivedAt - at > MAX_POSITION_AGE_MS || at - receivedAt > MAX_POSITION_FUTURE_MS
    || !Number.isFinite(coords.latitude) || Math.abs(coords.latitude) > 90
    || !Number.isFinite(coords.longitude) || Math.abs(coords.longitude) > 180
    || coords.accuracy === null || !Number.isFinite(coords.accuracy)
    || coords.accuracy < 0 || coords.accuracy > MAX_GPS_ACCURACY_METERS) return null;
  return {
    speedKmh,
    at,
    location: { latitude: coords.latitude, longitude: coords.longitude, accuracyMeters: coords.accuracy },
  };
}
