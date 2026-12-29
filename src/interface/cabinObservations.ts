import type { RefObject } from 'react';
import { summarizeCabin, type CabinFrames } from '../shared/cabin';
import type { ObservationProvider } from '../shared/observations';
import type { Dashcam } from '../video';

/** Nombre d'images analysées et écart entre elles : environ 3 secondes d'observation. */
const SAMPLES = 6;
const INTERVAL_MS = 500;

/**
 * F08 réel : ML Kit regarde l'image de la caméra avant pendant l'enregistrement de l'habitacle
 * (visages, yeux, mouvement). Les images restent sur le téléphone ; seul le résumé est utilisé.
 */
export function createCameraObservations(dashcam: RefObject<Dashcam | null>): ObservationProvider {
  return {
    name: 'ML Kit',
    async observe() {
      const camera = dashcam.current;
      if (!camera?.observeCabin) return null;
      const raw = await camera.observeCabin(SAMPLES, INTERVAL_MS);
      return summarizeCabin(JSON.parse(raw) as CabinFrames);
    },
  };
}

/** Le réglage de démonstration « Occupant sans réaction » garde la main sur l'IA réelle. */
export function withDemoOverride(real: ObservationProvider, demo: ObservationProvider, useDemo: () => boolean): ObservationProvider {
  return {
    name: real.name,
    observe: incidentId => (useDemo() ? demo.observe(incidentId) : real.observe(incidentId)),
  };
}
