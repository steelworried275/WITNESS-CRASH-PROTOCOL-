/** F02 : un trajet démarre au-delà de 10 km/h pendant 1 minute. */
export const START_SPEED_KMH = 10;
export const START_AFTER_MS = 60_000;
/** F02 : un trajet s'arrête après 5 minutes à l'arrêt ; un feu rouge ne le termine pas. */
export const STOPPED_BELOW_KMH = 1;
export const STOP_AFTER_MS = 5 * 60_000;

export type AutoTripState = {
  fastSince?: number;
  stoppedSince?: number;
};

export type AutoTripAction = 'start' | 'end' | null;

export function nextAutoTrip(
  state: AutoTripState,
  speedKmh: number,
  now: number,
  inTrip: boolean,
): { state: AutoTripState; action: AutoTripAction } {
  if (!inTrip) {
    if (speedKmh < START_SPEED_KMH) return { state: {}, action: null };
    const fastSince = state.fastSince ?? now;
    if (now - fastSince >= START_AFTER_MS) return { state: {}, action: 'start' };
    return { state: { fastSince }, action: null };
  }
  if (speedKmh >= STOPPED_BELOW_KMH) return { state: {}, action: null };
  const stoppedSince = state.stoppedSince ?? now;
  if (now - stoppedSince >= STOP_AFTER_MS) return { state: {}, action: 'end' };
  return { state: { stoppedSince }, action: null };
}
