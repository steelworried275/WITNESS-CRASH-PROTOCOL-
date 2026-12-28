import assert from 'node:assert/strict';
import test from 'node:test';
import { createCollisionDetector, COOLDOWN_MS, CONFIRMATION_WINDOW_MS } from '../src/sensors/detector.ts';
import {
  accelerationToG, speedMpsToKmh, positionToSpeedSample, STANDARD_GRAVITY,
  type PositionReading,
} from '../src/sensors/samples.ts';
import type { CollisionEvent, SpeedSample } from '../src/shared/types.ts';

const location = { latitude: 33.57, longitude: -7.59, accuracyMeters: 8 };
type Shock = { at: number; duration: number; g: number };

/** Traces à 50 Hz, GPS à 1 Hz ; aucune horloge réelle, aucun module natif. */
function trace({ shocks = [], speed = () => 50, end = 9_000, gps = () => true, noise = 0.15, sound }: {
  shocks?: Shock[];
  speed?: (at: number) => number;
  end?: number;
  gps?: (at: number) => boolean;
  noise?: number;
  /** Niveau du micro en dBFS, mesuré toutes les 250 ms ; absent = micro indisponible. */
  sound?: (at: number) => number;
}) {
  const detector = createCollisionDetector();
  const events: CollisionEvent[] = [];
  const collect = (event: CollisionEvent | null) => { if (event) events.push(event); };
  for (let at = 0; at <= end; at += 20) {
    if (sound && at % 250 === 0) collect(detector.addSound({ at, levelDb: sound(at) }));
    if (at % 1_000 === 0 && gps(at)) collect(detector.addSpeed({ speedKmh: speed(at), at, location }));
    const shock = shocks.find(pulse => at >= pulse.at && at < pulse.at + pulse.duration);
    collect(detector.addMotion({ at, linearG: shock?.g ?? noise }));
  }
  return events;
}

test('severe crash at 50 km/h: sustained 5 g shock and stop within 3 s emit exactly once', () => {
  const events = trace({
    shocks: [{ at: 4_000, duration: 120, g: 5 }],
    speed: at => at < 5_000 ? 50 : 0,
  });
  assert.deepEqual(events, [{ severity: 'severe', detectedAt: 4_000, peakG: 5, speedBeforeKmh: 50, location }]);
});

test('light collision at 15 km/h: moderate shock and slowdown emit one minor event', () => {
  const events = trace({
    shocks: [{ at: 4_000, duration: 100, g: 2.5 }],
    speed: at => at < 5_000 ? 15 : 8,
  });
  assert.deepEqual(events.map(event => event.severity), ['minor']);
});

test('low-speed exception needs a longer moderate shock and a fresh GPS confirmation', () => {
  const shocks = [{ at: 4_000, duration: 160, g: 2.5 }];
  assert.equal(trace({ shocks, speed: () => 10 }).length, 1);
  assert.equal(trace({ shocks, speed: () => 10 })[0]?.severity, 'minor');
  assert.deepEqual(trace({ shocks: [{ ...shocks[0], duration: 100 }], speed: () => 10 }), []);
  assert.deepEqual(trace({ shocks, speed: () => 10, gps: at => at <= 4_000 }), []);
});

test('pothole or speed bump at 50 km/h: a shock without slowdown emits nothing', () => {
  for (const g of [2.5, 5]) {
    assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 160, g }] }), []);
  }
});

test('phone dropped while parked: a short or moderate impact emits nothing', () => {
  assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 60, g: 8 }], speed: () => 0 }), []);
  assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 160, g: 2.5 }], speed: () => 0 }), []);
});

test('hit while stopped (red light): a strong, sustained impact emits one minor event', () => {
  const events = trace({ shocks: [{ at: 4_000, duration: 120, g: 3.5 }], speed: () => 0 });
  assert.deepEqual(events, [{ severity: 'minor', detectedAt: 4_000, peakG: 3.5, speedBeforeKmh: 0, location }]);
  // Même sans point GPS après le choc : à l'arrêt, la vitesse d'avant suffit.
  assert.equal(trace({ shocks: [{ at: 4_000, duration: 120, g: 3.5 }], speed: () => 0, gps: at => at <= 4_000 }).length, 1);
});

test('severe crash that cuts the GPS: a very violent shock at road speed is still severe', () => {
  const events = trace({ shocks: [{ at: 4_000, duration: 120, g: 7 }], gps: at => at <= 4_000 });
  assert.deepEqual(events, [{ severity: 'severe', detectedAt: 4_000, peakG: 7, speedBeforeKmh: 50, location }]);
});

test('GPS lost after a shock: moderate shocks, low speeds or unknown speed emit nothing', () => {
  assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 120, g: 5 }], gps: at => at <= 4_000 }), []);
  assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 120, g: 7 }], speed: () => 20, gps: at => at <= 4_000 }), []);
  assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 120, g: 7 }], gps: () => false }), []);
});

test('phone dropped or knocked at constant speed: narrow spikes emit nothing', () => {
  for (const speedKmh of [10, 15, 50]) {
    for (const g of [2.5, 8]) {
      assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 20, g }], speed: () => speedKmh }), []);
    }
  }
});

test('harsh braking without a shock emits nothing', () => {
  assert.deepEqual(trace({ speed: at => at < 5_000 ? 50 : 0, noise: 0.9 }), []);
});

test('two shocks 5 s apart emit only once during cooldown', () => {
  const events = trace({
    shocks: [{ at: 4_000, duration: 120, g: 5 }, { at: 9_000, duration: 120, g: 5 }],
    speed: at => at < 5_000 || (at >= 8_000 && at < 10_000) ? 50 : 0,
    end: 15_000,
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].severity, 'severe');
});

test('a new crash after the 30 s cooldown can emit again', () => {
  const secondAt = 4_000 + CONFIRMATION_WINDOW_MS + COOLDOWN_MS + 2_000;
  const events = trace({
    shocks: [{ at: 4_000, duration: 120, g: 5 }, { at: secondAt, duration: 120, g: 5 }],
    speed: at => at < 5_000 || (at >= secondAt - 2_000 && at < secondAt + 1_000) ? 50 : 0,
    end: secondAt + 5_000,
  });
  assert.deepEqual(events.map(event => event.severity), ['severe', 'severe']);
});

test('a stop outside the 3 s window cannot confirm the earlier shock', () => {
  assert.deepEqual(trace({
    shocks: [{ at: 4_000, duration: 120, g: 5 }],
    speed: at => at < 8_000 ? 50 : 0,
    end: 12_000,
  }), []);
});

test('a stop at the 3 s boundary is accepted and never first reported as minor', () => {
  const events = trace({
    shocks: [{ at: 4_000, duration: 120, g: 5 }],
    speed: at => at < 5_000 ? 50 : at < 7_000 ? 20 : 0,
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].severity, 'severe');
});

test('missing or stale GPS never invents a stop', () => {
  const shocks = [{ at: 4_000, duration: 120, g: 5 }];
  assert.deepEqual(trace({ shocks, gps: () => false }), []);
  assert.deepEqual(trace({ shocks, gps: at => at <= 4_000 }), []);
  assert.deepEqual(trace({ shocks, gps: at => at <= 2_000 || at >= 5_000, speed: at => at < 5_000 ? 50 : 0 }), []);
});

test('isolated high noise spikes and gaps between motion samples cannot fake a sustained shock', () => {
  const detector = createCollisionDetector();
  detector.addSpeed({ speedKmh: 50, at: 0 });
  for (const at of [100, 200, 300]) assert.equal(detector.addMotion({ at, linearG: 6 }), null);
  detector.addMotion({ at: 320, linearG: 0 });
  detector.addSpeed({ speedKmh: 0, at: 1_000 });
  assert.equal(detector.addMotion({ at: 4_000, linearG: 0 }), null);
});

test('invalid and out-of-order measurements cannot corrupt a valid pending detection', () => {
  const detector = createCollisionDetector();
  detector.addSpeed({ speedKmh: 50, at: 0 });
  for (const at of [100, 120, 140, 160]) detector.addMotion({ at, linearG: 5 });
  for (const sample of [{ at: 150, linearG: 0 }, { at: 180, linearG: NaN }, { at: NaN, linearG: 8 }]) {
    assert.equal(detector.addMotion(sample), null);
  }
  detector.addMotion({ at: 180, linearG: 0 });
  detector.addSpeed({ speedKmh: 0, at: 1_000 });
  for (const sample of [{ at: 999, speedKmh: 100 }, { at: 1_500, speedKmh: -1 }, { at: NaN, speedKmh: 0 }]) {
    assert.equal(detector.addSpeed(sample), null);
  }
  assert.equal(detector.addMotion({ at: 3_100, linearG: 0 })?.severity, 'severe');
});

test('reset discards partial evidence and preserves the cooldown of a confirmed event', () => {
  const detector = createCollisionDetector();
  const pulse = (at: number) => {
    detector.addSpeed({ speedKmh: 50, at: at - 100 });
    for (let delta = 0; delta <= 80; delta += 20) detector.addMotion({ at: at + delta, linearG: 5 });
    detector.addMotion({ at: at + 100, linearG: 0 });
    detector.addSpeed({ speedKmh: 0, at: at + 1_000 });
  };
  pulse(1_000);
  detector.reset();
  assert.equal(detector.addMotion({ at: 4_000, linearG: 0 }), null);
  pulse(5_000);
  assert.equal(detector.addMotion({ at: 8_000, linearG: 0 })?.severity, 'severe');
  detector.reset();
  pulse(10_000);
  assert.equal(detector.addMotion({ at: 13_000, linearG: 0 }), null);
});

test('GPS speed conversion uses m/s to km/h; unknown speed is not zero', () => {
  assert.equal(speedMpsToKmh(10), 36);
  assert.equal(speedMpsToKmh(50 / 3.6), 50);
  assert.equal(speedMpsToKmh(0), 0);
  for (const value of [null, undefined, -1, NaN, Infinity]) assert.equal(speedMpsToKmh(value), null);
});

test('acceleration is normalized in g without gravity, with a gravity-magnitude fallback', () => {
  assert.equal(accelerationToG({ x: 0, y: STANDARD_GRAVITY * 4, z: 0 }), 4);
  assert.equal(accelerationToG(null, { x: 0, y: 0, z: STANDARD_GRAVITY }), 0);
  assert.equal(accelerationToG(null, { x: 0, y: 0, z: STANDARD_GRAVITY * 5 }), 4);
  assert.equal(accelerationToG({ x: NaN, y: 0, z: 0 }), null);
  assert.equal(accelerationToG(null), null);
});

test('valid GPS readings retain their Unix timestamp and location in the shared contract', () => {
  const reading: PositionReading = {
    timestamp: 10_000,
    coords: { speed: 10, latitude: location.latitude, longitude: location.longitude, accuracy: 8 },
  };
  const expected: SpeedSample = { speedKmh: 36, at: 10_000, location };
  assert.deepEqual(positionToSpeedSample(reading, 10_050), expected);
  const invalid: PositionReading[] = [
    { ...reading, timestamp: 7_999 },
    { ...reading, timestamp: 10_501 },
    ...[{ speed: null }, { speed: -1 }, { speed: Infinity }, { accuracy: 100 }, { accuracy: null },
      { latitude: 91 }, { longitude: NaN }].map(coords => ({ ...reading, coords: { ...reading.coords, ...coords } })),
  ];
  for (const value of invalid) assert.equal(positionToSpeedSample(value, 10_000), null);
});

test('noise (F04): a very loud bang makes a 3.5 g crash with a sudden stop severe', () => {
  const crash = { shocks: [{ at: 4_000, duration: 120, g: 3.5 }], speed: (at: number) => at < 5_000 ? 50 : 0 };
  const loud = trace({ ...crash, sound: at => at >= 4_000 && at < 4_500 ? -3 : -45 });
  assert.deepEqual(loud, [{ severity: 'severe', detectedAt: 4_000, peakG: 3.5, speedBeforeKmh: 50, location, soundLevelDb: -3 }]);
  // Même choc, cabine calme : accident mineur (le conducteur confirme).
  assert.deepEqual(trace({ ...crash, sound: () => -45 }).map(event => event.severity), ['minor']);
  // Micro indisponible : la détection ne change pas.
  assert.deepEqual(trace(crash).map(event => event.severity), ['minor']);
});

test('noise never downgrades or invents an event', () => {
  // Choc fort + arrêt, cabine calme : reste grave.
  const quietSevere = trace({ shocks: [{ at: 4_000, duration: 120, g: 5 }], speed: at => at < 5_000 ? 50 : 0, sound: () => -50 });
  assert.equal(quietSevere[0]?.severity, 'severe');
  // Bruit fort sans choc (klaxon, musique) : rien.
  assert.deepEqual(trace({ sound: () => -1 }), []);
  // Bruit fort et nid-de-poule sans ralentissement : rien.
  assert.deepEqual(trace({ shocks: [{ at: 4_000, duration: 120, g: 3.5 }], sound: () => -1 }), []);
});
