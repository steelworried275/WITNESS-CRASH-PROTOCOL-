import type { CollisionEvent, SoundLevelSample, SpeedSample } from './types.ts';

/**
 * Canal d'événements entre la partie Capteurs (membre 2) et l'interface (membre 3).
 *
 * Membre 2 : appeler `detection.collision.emit(...)` et `detection.speed.emit(...)`.
 * Membre 3 : s'abonner avec `detection.collision.on(...)` et `detection.speed.on(...)`.
 */
type Listener<T> = (value: T) => void;

function channel<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    emit(value: T) {
      for (const listener of [...listeners]) listener(value);
    },
    on(listener: Listener<T>) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const detection = {
  collision: channel<CollisionEvent>(),
  speed: channel<SpeedSample>(),
  /** Niveau sonore du micro pendant un trajet (F04), sans enregistrement du son (RG09). */
  sound: channel<SoundLevelSample>(),
};
