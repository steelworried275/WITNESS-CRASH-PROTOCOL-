import assert from 'node:assert/strict';
import test from 'node:test';
import { startSensorSession, type SensorSource } from '../src/sensors/session.ts';
import { detection } from '../src/shared/detection.ts';
import type { MotionSample } from '../src/sensors/detector.ts';
import type { CollisionEvent, SpeedSample } from '../src/shared/types.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture(overrides: Partial<SensorSource> = {}) {
  const speeds: SpeedSample[] = [];
  const collisions: CollisionEvent[] = [];
  const warnings: string[] = [];
  let activeListener: (active: boolean) => void = () => {};
  let speedListener: (sample: SpeedSample) => void = () => {};
  let motionListener: (sample: MotionSample) => void = () => {};
  let gpsError: () => void = () => {};
  const calls = { permission: 0, gps: 0, motion: 0, gpsRemoved: 0, motionRemoved: 0, stateRemoved: 0 };
  const source: SensorSource = {
    isActive: () => true,
    onActiveChange(listener) { activeListener = listener; return { remove() { calls.stateRemoved++; } }; },
    async requestLocationPermission() { calls.permission++; return true; },
    async motionAvailable() { return true; },
    watchMotion(listener) {
      calls.motion++;
      motionListener = listener;
      return { remove() { calls.motionRemoved++; } };
    },
    async watchSpeed(listener, onError) {
      calls.gps++;
      speedListener = listener;
      gpsError = onError;
      return { remove() { calls.gpsRemoved++; } };
    },
    emitSpeed(sample) { speeds.push(sample); },
    emitCollision(event) { collisions.push(event); },
    warn(message) { warnings.push(message); },
    ...overrides,
  };
  return {
    source, calls, speeds, collisions, warnings,
    active: (value: boolean) => activeListener(value),
    speed: (sample: SpeedSample) => speedListener(sample),
    motion: (sample: MotionSample) => motionListener(sample),
    gpsError: () => gpsError(),
  };
}

test('permission refusal starts no native subscriptions and warns in French', async () => {
  const f = fixture({ requestLocationPermission: async () => false });
  const stop = startSensorSession(f.source);
  await flush();
  assert.equal(f.calls.gps, 0);
  assert.equal(f.calls.motion, 0);
  assert.match(f.warnings[0], /Localisation refusée/);
  stop();
});

test('unmount before permission resolves never starts sensors', async () => {
  const permission = deferred<boolean>();
  const f = fixture({ requestLocationPermission: () => permission.promise });
  const stop = startSensorSession(f.source);
  stop();
  permission.resolve(true);
  await flush();
  assert.equal(f.calls.gps, 0);
  assert.equal(f.calls.motion, 0);
  assert.equal(f.calls.stateRemoved, 1);
});

test('a GPS subscription resolving after unmount is immediately removed', async () => {
  const pending = deferred<{ remove(): void }>();
  let removed = 0;
  const f = fixture({ watchSpeed: () => pending.promise });
  const stop = startSensorSession(f.source);
  await flush();
  stop();
  pending.resolve({ remove() { removed++; } });
  await flush();
  assert.equal(removed, 1);
  assert.equal(f.calls.motion, 0);
});

test('foreground changes stop and resume both streams; cleanup is idempotent', async () => {
  const f = fixture();
  const stop = startSensorSession(f.source);
  await flush();
  assert.equal(f.calls.motion, 1);
  f.active(false);
  f.speed({ speedKmh: 50, at: 0 });
  f.motion({ linearG: 5, at: 100 });
  assert.equal(f.speeds.length, 0);
  assert.equal(f.calls.gpsRemoved, 1);
  assert.equal(f.calls.motionRemoved, 1);
  f.active(true);
  f.active(true);
  await flush();
  assert.equal(f.calls.gps, 2);
  assert.equal(f.calls.motion, 2);
  assert.equal(f.calls.permission, 1);
  stop();
  stop();
  assert.equal(f.calls.gpsRemoved, 2);
  assert.equal(f.calls.motionRemoved, 2);
  assert.equal(f.calls.stateRemoved, 1);
});

test('backgrounding during GPS startup removes the late watcher and starts no motion stream', async () => {
  const pending = deferred<{ remove(): void }>();
  let removed = 0;
  const f = fixture({ watchSpeed: () => pending.promise });
  const stop = startSensorSession(f.source);
  await flush();
  f.active(false);
  pending.resolve({ remove() { removed++; } });
  await flush();
  assert.equal(removed, 1);
  assert.equal(f.calls.motion, 0);
  stop();
});

test('missing motion hardware still supplies GPS for the existing automatic-trip interface', async () => {
  const f = fixture({ motionAvailable: async () => false });
  const stop = startSensorSession(f.source);
  await flush();
  f.speed({ speedKmh: 36, at: 0 });
  assert.equal(f.speeds[0].speedKmh, 36);
  assert.equal(f.calls.motion, 0);
  assert.match(f.warnings[0], /mouvement indisponible/);
  stop();
});

test('startup rejection is handled without a leaking GPS subscription', async () => {
  const f = fixture({ motionAvailable: async () => { throw new Error('native unavailable'); } });
  const stop = startSensorSession(f.source);
  await flush();
  assert.equal(f.calls.gpsRemoved, 1);
  assert.equal(f.calls.motion, 0);
  assert.match(f.warnings[0], /Impossible de démarrer/);
  stop();
});

test('late startup rejection after unmount does not warn or leak', async () => {
  const pending = deferred<{ remove(): void }>();
  const f = fixture({ watchSpeed: () => pending.promise });
  const stop = startSensorSession(f.source);
  await flush();
  stop();
  pending.reject(new Error('cancelled native watch'));
  await flush();
  assert.deepEqual(f.warnings, []);
});

test('speed events stay near 1 Hz and reject duplicate, invalid and out-of-order samples', async () => {
  const f = fixture();
  const stop = startSensorSession(f.source);
  await flush();
  for (const at of [0, 100, 1_000, 1_000, 999, 1_500, 2_000]) f.speed({ at, speedKmh: 50 });
  f.speed({ at: 3_000, speedKmh: NaN });
  f.speed({ at: 3_000, speedKmh: -1 });
  assert.deepEqual(f.speeds.map(sample => sample.at), [0, 1_000, 2_000]);
  stop();
});

test('native traces publish through the existing shared channels and stop publishing after cleanup', async () => {
  const speeds: SpeedSample[] = [];
  const events: CollisionEvent[] = [];
  const offSpeed = detection.speed.on(sample => speeds.push(sample));
  const offCollision = detection.collision.on(event => events.push(event));
  const f = fixture({ emitSpeed: detection.speed.emit, emitCollision: detection.collision.emit });
  const stop = startSensorSession(f.source);
  try {
    await flush();
    f.speed({ at: 0, speedKmh: 50, location: { latitude: 33.57, longitude: -7.59 } });
    for (const at of [100, 120, 140, 160, 180]) f.motion({ at, linearG: 5 });
    f.motion({ at: 200, linearG: 0 });
    f.speed({ at: 1_000, speedKmh: 0 });
    f.motion({ at: 3_100, linearG: 0 });
    assert.deepEqual(speeds.map(sample => sample.speedKmh), [50, 0]);
    assert.deepEqual(events, [{
      severity: 'severe', detectedAt: 100, peakG: 5, speedBeforeKmh: 50,
      location: { latitude: 33.57, longitude: -7.59 },
    }]);
    stop();
    f.speed({ at: 40_000, speedKmh: 50 });
    f.motion({ at: 40_100, linearG: 5 });
    assert.equal(speeds.length, 2);
    assert.equal(events.length, 1);
  } finally { stop(); offSpeed(); offCollision(); }
});

test('GPS errors discard an unconfirmed shock instead of turning an outage into a collision', async () => {
  const f = fixture();
  const stop = startSensorSession(f.source);
  await flush();
  f.speed({ at: 0, speedKmh: 50 });
  for (const at of [100, 120, 140, 160, 180]) f.motion({ at, linearG: 5 });
  f.motion({ at: 200, linearG: 0 });
  f.gpsError();
  f.speed({ at: 1_000, speedKmh: 0 });
  f.motion({ at: 3_100, linearG: 0 });
  assert.deepEqual(f.collisions, []);
  assert.equal(f.warnings.length, 1);
  stop();
});

test('an explicit GPS error preserves the severe fallback for a violent crash at road speed', async () => {
  const f = fixture();
  const stop = startSensorSession(f.source);
  await flush();
  f.speed({ at: 0, speedKmh: 50 });
  for (const at of [100, 120, 140, 160, 180]) f.motion({ at, linearG: 7 });
  f.motion({ at: 200, linearG: 0 });
  f.gpsError();
  f.motion({ at: 3_100, linearG: 0 });
  assert.equal(f.collisions.length, 1);
  assert.equal(f.collisions[0].severity, 'severe');
  stop();
});
