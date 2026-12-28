import assert from 'node:assert/strict';
import test from 'node:test';
import { clipPath, readConfig, reportArgs, toTicket, uploadTarget } from '../src/backend/mapping.ts';
import { SupabaseIncidentApi, type SupabaseLike } from '../src/backend/supabaseIncidentApi.ts';
import { emptyProfile } from '../src/interface/logic/profile.ts';
import type { CollisionEvent } from '../src/shared/types.ts';

const config = { url: 'https://demo.supabase.co', anonKey: 'anon-key' };
const session = { userId: 'user-1', accessToken: 'token-1' };
const profile = { ...emptyProfile, fullName: 'Yassine', phone: '0600000000', plate: 'ABC', emergencyNumber: '0600000001' };
const collision: CollisionEvent = {
  severity: 'severe', detectedAt: Date.UTC(2026, 11, 28, 10), peakG: 7, speedBeforeKmh: 50,
  location: { latitude: 33.57, longitude: -7.59 }, soundLevelDb: -3,
};
const serverTicket = { id: 'inc-1', severity: 'severe', status: 'countdown', priority: 'normal', deadlineAt: 130_000, serverNow: 100_000, alertSentAt: null };

/** Faux client Supabase : enregistre les appels et rejoue des réponses prévues. */
function fakeClient(answers: Record<string, unknown> = {}) {
  const calls: { name: string; args?: Record<string, unknown> }[] = [];
  const inserts: { table: string; row: Record<string, unknown> }[] = [];
  const client: SupabaseLike = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      const answer = answers[name];
      if (answer instanceof Error) return { data: null, error: { message: answer.message } };
      return { data: answer ?? null, error: null };
    },
    from: table => ({ insert: async row => { inserts.push({ table, row }); return { error: null }; } }),
  };
  return { client, calls, inserts };
}

function api(answers: Record<string, unknown> = {}, trip: string | null = 'trip-1') {
  const fake = fakeClient(answers);
  return { ...fake, api: new SupabaseIncidentApi(fake.client, config, async () => session, () => trip ?? undefined, () => 'fallback-trip') };
}

test('config: only an https URL with an anon key enables the real server', () => {
  assert.deepEqual(readConfig({ EXPO_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co/', EXPO_PUBLIC_SUPABASE_ANON_KEY: ' anon-key ' }), config);
  assert.equal(readConfig({ EXPO_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co' }), null);
  assert.equal(readConfig({ EXPO_PUBLIC_SUPABASE_URL: 'http://demo', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'k' }), null);
});

test('report: the profile is synced first, then the incident is reported on the current trip', async () => {
  const { api: server, calls } = api({ report_incident: serverTicket });
  const ticket = await server.reportIncident({ incidentId: 'inc-1', collision, profile });
  assert.deepEqual(calls.map(call => call.name), ['save_profile', 'report_incident']);
  assert.deepEqual(calls[1].args, reportArgs('inc-1', 'trip-1', collision));
  assert.equal(calls[1].args?.p_sound_db, -3);
  assert.deepEqual(ticket, { ...serverTicket, alertSentAt: undefined });
  // Profil inchangé : pas de nouvel envoi.
  await server.reportIncident({ incidentId: 'inc-1', collision, profile });
  assert.deepEqual(calls.map(call => call.name), ['save_profile', 'report_incident', 'report_incident']);
});

test('report without a trip in progress still attaches the incident to a trip', async () => {
  const { api: server, calls } = api({ report_incident: serverTicket }, null);
  await server.reportIncident({ incidentId: 'inc-1', collision, profile });
  assert.equal(calls[1].args?.p_trip, 'fallback-trip');
});

test('server errors reach the app as readable messages (e.g. cancel after the deadline)', async () => {
  const { api: server } = api({ cancel_incident: new Error('L’alerte a déjà été envoyée.') });
  await assert.rejects(server.cancelIncident('inc-1'), /déjà été envoyée/);
});

test('unexpected server answers are rejected instead of being trusted', () => {
  assert.throws(() => toTicket({ id: 'x', status: 'whatever', serverNow: 1 }));
  assert.throws(() => toTicket(null));
});

test('escalation and claims call the matching server rules', async () => {
  const { api: server, calls } = api({
    escalate_incident: { ...serverTicket, priority: 'high' },
    submit_claim: { ...serverTicket, status: 'claim_sent', deadlineAt: null },
  });
  const observation = { occupants: 1, eyesOpen: false, moving: false, unresponsive: true, observedAt: 0 };
  assert.equal((await server.escalateIncident('inc-1', observation)).priority, 'high');
  assert.equal((await server.submitClaim('inc-1', { towTruck: true })).status, 'claim_sent');
  assert.deepEqual(calls.map(call => [call.name, call.args]), [
    ['escalate_incident', { p_id: 'inc-1', p_observation: observation }],
    ['submit_claim', { p_id: 'inc-1', p_tow_truck: true }],
  ]);
});

test('heartbeats carry position, speed and battery (F10)', async () => {
  const { api: server, inserts } = api();
  await server.sendHeartbeat({ tripId: 'trip-1', at: Date.UTC(2026, 11, 28), location: { latitude: 1, longitude: 2 }, speedKmh: 40, batteryPercent: 18.6 });
  await server.sendHeartbeat({ tripId: 'trip-1', at: Date.UTC(2026, 11, 28) });
  assert.deepEqual(inserts.map(insert => insert.row), [
    { trajet_id: 'trip-1', horodatage: '2026-12-28T00:00:00.000Z', latitude: 1, longitude: 2, vitesse: 40, batterie: 19 },
    { trajet_id: 'trip-1', horodatage: '2026-12-28T00:00:00.000Z', latitude: null, longitude: null, vitesse: null, batterie: null },
  ]);
});

test('clips upload to the private bucket under the driver folder, then get recorded (F11)', async () => {
  assert.equal(clipPath('user-1', 'inc-1', 'front'), 'user-1/inc-1/avant.mp4');
  const target = uploadTarget(config, session, { incidentId: 'inc-1', camera: 'rear' });
  assert.equal(target.url, 'https://demo.supabase.co/storage/v1/upload/resumable');
  assert.equal(target.metadata?.bucketName, 'incident-media');
  assert.equal(target.metadata?.objectName, 'user-1/inc-1/arriere.mp4');
  assert.equal(target.headers?.authorization, 'Bearer token-1');

  const { api: server, inserts } = api();
  await server.clipUploaded({ id: 'inc-1/rear', incidentId: 'inc-1', camera: 'rear', uri: 'file:///x', savedAt: 0 });
  assert.deepEqual(inserts, [{ table: 'clips', row: {
    incident_id: 'inc-1', camera: 'arriere', chemin_stockage: 'user-1/inc-1/arriere.mp4', statut_envoi: 'envoye',
  } }]);
});

test('offline: no upload target, so the queue keeps the clip and retries later', async () => {
  const fake = fakeClient();
  const server = new SupabaseIncidentApi(fake.client, config, async () => { throw new Error('offline'); }, () => 'trip-1', () => 'x');
  assert.equal(await server.resolveUploadTarget({ id: 'a/rear', incidentId: 'a', camera: 'rear', uri: '', savedAt: 0 }), null);
});
