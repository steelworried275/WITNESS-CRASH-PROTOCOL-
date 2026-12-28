import type { CollisionEvent, SpeedSample } from '../shared/types.ts';
import { createCollisionDetector, type MotionSample, type SoundSample } from './detector.ts';

// Limiter le canal partagé à environ une vitesse par seconde, même si Android livre une rafale.
export const SPEED_EMIT_INTERVAL_MS = 1_000;

type Subscription = { remove(): void };

/** Adaptateur injectable : permet de vérifier les courses asynchrones sans charger React Native. */
export type SensorSource = {
  isActive(): boolean;
  onActiveChange(listener: (active: boolean) => void): Subscription;
  requestLocationPermission(): Promise<boolean>;
  motionAvailable(): Promise<boolean>;
  watchMotion(listener: (sample: MotionSample) => void): Subscription;
  watchSpeed(listener: (sample: SpeedSample) => void, onError: () => void): Promise<Subscription>;
  /** Facultatif : niveau sonore du micro (F04), fourni par l'écran de trajet. */
  watchSound?(listener: (sample: SoundSample) => void): Subscription;
  emitSpeed(sample: SpeedSample): void;
  emitCollision(event: CollisionEvent): void;
  warn(message: string): void;
};

export function startSensorSession(source: SensorSource): () => void {
  const detector = createCollisionDetector();
  let stopped = false;
  let active = false;
  let generation = 0;
  let permission: Promise<boolean> | undefined;
  let motion: Subscription | undefined;
  let gps: Subscription | undefined;
  let sound: Subscription | undefined;

  function suspend() {
    generation++;
    motion?.remove();
    gps?.remove();
    sound?.remove();
    motion = gps = sound = undefined;
    detector.reset();
  }

  async function begin(current: number) {
    const live = () => !stopped && active && generation === current;
    try {
      permission ??= source.requestLocationPermission();
      const allowed = await permission;
      if (!live()) return;
      if (!allowed) {
        source.warn('Localisation refusée : les capteurs ne démarrent pas. Autorisez-la dans les paramètres puis relancez Witness.');
        return;
      }
      let lastSampleAt = -Infinity;
      let lastEmittedAt = -Infinity;
      const subscription = await source.watchSpeed(sample => {
        if (!live()) return;
        if (!Number.isFinite(sample.at) || !Number.isFinite(sample.speedKmh)
          || sample.speedKmh < 0 || sample.at <= lastSampleAt) return;
        lastSampleAt = sample.at;
        // La vitesse précède la collision afin que le trajet automatique soit déjà informé.
        if (sample.at - lastEmittedAt >= SPEED_EMIT_INTERVAL_MS) {
          lastEmittedAt = sample.at;
          source.emitSpeed(sample);
        }
        const event = detector.addSpeed(sample);
        if (event) source.emitCollision(event);
      }, () => {
        if (!live()) return;
        detector.reset();
        source.warn('GPS indisponible : détection suspendue jusqu’aux prochaines mesures fiables.');
      });
      if (!live()) { subscription.remove(); return; }
      gps = subscription;
      sound = source.watchSound?.(sample => {
        if (live()) detector.addSound(sample);
      });
      const available = await source.motionAvailable();
      if (!live()) return;
      if (!available) {
        source.warn('Capteur de mouvement indisponible : seule la vitesse GPS est transmise.');
        return;
      }
      motion = source.watchMotion(sample => {
        if (!live()) return;
        const event = detector.addMotion(sample);
        if (event) source.emitCollision(event);
      });
    } catch {
      if (!live()) return;
      suspend();
      permission = undefined;
      source.warn('Impossible de démarrer les capteurs. Vérifiez la localisation puis revenez dans Witness.');
    }
  }

  function setActive(next: boolean) {
    if (stopped || next === active) return;
    active = next;
    suspend();
    if (active) void begin(generation);
  }

  const appState = source.onActiveChange(setActive);
  setActive(source.isActive());
  return () => {
    if (stopped) return;
    stopped = true;
    suspend();
    appState.remove();
  };
}
