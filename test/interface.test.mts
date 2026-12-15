import assert from 'node:assert/strict';
import test from 'node:test';
import { clockOffset, displaySeconds, remainingMs, shortenOnly } from '../src/interface/logic/countdown.ts';
import { nextAutoTrip, START_AFTER_MS, STOP_AFTER_MS } from '../src/interface/logic/trip.ts';
import { cleanProfile, emptyProfile, mergeStoredProfile, validateProfile } from '../src/interface/logic/profile.ts';
import { MockIncidentApi } from '../src/shared/mocks/mockIncidentApi.ts';
import type { CollisionEvent, DriverProfile } from '../src/shared/types.ts';

const profile: DriverProfile = {
  ...emptyProfile,
  fullName: 'Yassine',
  phone: '+212 600 000 000',
  plate: 'abc-123',
  contacts: [{ name: 'Sara', phone: '0611-223344' }],
  emergencyNumber: '0600000000',
};
const severe: CollisionEvent = { severity: 'severe', detectedAt: 0 };
const minor: CollisionEvent = { severity: 'minor', detectedAt: 0 };

test('countdown follows the server clock, whatever the phone clock says', () => {
  const offset = clockOffset(100_000, 98_000); // phone is 2 s behind the server
  assert.equal(remainingMs(130_000, offset, 98_000), 30_000);
  assert.equal(remainingMs(130_000, offset, 140_000), 0);
  assert.equal(displaySeconds(29_001), 30);
});

test('a new deadline can only bring the alert closer (RG01)', () => {
  assert.equal(shortenOnly(30_000, 10_000), 10_000);
  assert.equal(shortenOnly(10_000, 30_000), 10_000);
});

test('a trip starts after one minute above 10 km/h', () => {
  let step = nextAutoTrip({}, 50, 0, false);
  assert.equal(step.action, null);
  step = nextAutoTrip(step.state, 50, START_AFTER_MS - 1, false);
  assert.equal(step.action, null);
  step = nextAutoTrip(step.state, 50, START_AFTER_MS, false);
  assert.equal(step.action, 'start');
});

test('slowing down resets the start timer', () => {
  let step = nextAutoTrip({}, 50, 0, false);
  step = nextAutoTrip(step.state, 5, 30_000, false);
  step = nextAutoTrip(step.state, 50, 40_000, false);
  step = nextAutoTrip(step.state, 50, START_AFTER_MS + 30_000, false);
  assert.equal(step.action, null);
});

test('a red light does not end the trip, five minutes stopped does', () => {
  let step = nextAutoTrip({}, 0, 0, true);
  step = nextAutoTrip(step.state, 0, 120_000, true);
  assert.equal(step.action, null);
  step = nextAutoTrip(step.state, 30, 130_000, true); // the light turns green
  step = nextAutoTrip(step.state, 0, 140_000, true);
  step = nextAutoTrip(step.state, 0, 140_000 + STOP_AFTER_MS, true);
  assert.equal(step.action, 'end');
});

test('profile validation lists every missing field', () => {
  assert.deepEqual(validateProfile(profile), []);
  const errors = validateProfile(emptyProfile);
  assert.ok(errors.some(error => error.includes('nom')));
  assert.ok(errors.some(error => error.includes('contact')));
  assert.ok(errors.some(error => error.includes('après une alerte')));
});

test('profile cleaning normalizes phones and drops empty contacts', () => {
  const cleaned = cleanProfile({ ...profile, contacts: [...profile.contacts, { name: ' ', phone: '' }] });
  assert.equal(cleaned.phone, '+212600000000');
  assert.equal(cleaned.plate, 'ABC-123');
  assert.deepEqual(cleaned.contacts, [{ name: 'Sara', phone: '0611223344' }]);
  assert.deepEqual(mergeStoredProfile(null), emptyProfile);
  assert.equal(mergeStoredProfile({ fullName: 'A' }).contacts.length, 1);
});

function clockedApi() {
  let now = 1_000_000;
  const api = new MockIncidentApi({ latencyMs: 0, now: () => now });
  return { api, advance: (ms: number) => { now += ms; } };
}

test('mock server sends the alert itself when nobody cancels', async () => {
  const { api, advance } = clockedApi();
  const ticket = await api.reportIncident({ incidentId: 'a', collision: severe, profile });
  assert.equal(ticket.status, 'countdown');
  assert.equal(ticket.deadlineAt! - ticket.serverNow, 30_000);
  advance(30_000);
  assert.equal((await api.getIncident('a')).status, 'alert_sent');
  await assert.rejects(api.cancelIncident('a'));
});

test('"Je vais bien" cancels before the deadline', async () => {
  const { api, advance } = clockedApi();
  await api.reportIncident({ incidentId: 'b', collision: severe, profile });
  advance(12_000);
  assert.equal((await api.cancelIncident('b')).status, 'cancelled');
  advance(60_000);
  assert.equal((await api.getIncident('b')).status, 'cancelled');
});

test('an unresponsive occupant shortens the countdown and never extends it', async () => {
  const { api, advance } = clockedApi();
  await api.reportIncident({ incidentId: 'c', collision: severe, profile });
  advance(5_000);
  const still = { occupants: 1, eyesOpen: false, moving: false, unresponsive: true, observedAt: 0 };
  const escalated = await api.escalateIncident('c', still);
  assert.equal(escalated.priority, 'high');
  assert.equal(escalated.deadlineAt! - escalated.serverNow, 10_000);
  advance(8_000); // only 2 s left now
  const again = await api.escalateIncident('c', still);
  assert.equal(again.deadlineAt! - again.serverNow, 2_000);
  const fine = await api.escalateIncident('c', { ...still, unresponsive: false });
  assert.equal(fine.deadlineAt, again.deadlineAt);
});

test('a minor incident waits for the driver, then sends the claim', async () => {
  const { api } = clockedApi();
  const ticket = await api.reportIncident({ incidentId: 'd', collision: minor, profile });
  assert.equal(ticket.status, 'awaiting_driver');
  assert.equal(ticket.deadlineAt, undefined);
  assert.equal((await api.submitClaim('d', { towTruck: true })).status, 'claim_sent');
});
