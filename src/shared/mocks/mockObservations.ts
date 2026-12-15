import { isUnresponsive, type ObservationProvider } from '../observations.ts';

export type ObservationScenario = 'responsive' | 'unresponsive';

/** Observations simulées pour la démonstration, en attendant ML Kit. */
export function createMockObservations(getScenario: () => ObservationScenario): ObservationProvider {
  return {
    name: 'simulation',
    async observe() {
      await new Promise(done => setTimeout(done, 1_500));
      const still = getScenario() === 'unresponsive';
      const eyesOpen = !still;
      const moving = !still;
      return {
        occupants: 2,
        eyesOpen,
        moving,
        unresponsive: isUnresponsive(eyesOpen, moving),
        observedAt: Date.now(),
      };
    },
  };
}
