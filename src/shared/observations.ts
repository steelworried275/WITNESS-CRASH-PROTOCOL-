import type { Observation } from './types.ts';

/**
 * Source facultative d'observations de l'IA (occupants, yeux ouverts, mouvement).
 * Une implémentation ML Kit pourra remplacer `noObservations` plus tard.
 */
export interface ObservationProvider {
  readonly name: string;
  observe(incidentId: string): Promise<Observation | null>;
}

export const noObservations: ObservationProvider = {
  name: 'aucune',
  observe: async () => null,
};

/** Un occupant ne réagit pas quand ses yeux sont fermés et qu'il ne bouge pas. */
export function isUnresponsive(eyesOpen: boolean | undefined, moving: boolean | undefined) {
  return eyesOpen === false && moving === false;
}
