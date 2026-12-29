import assert from 'node:assert/strict';
import test from 'node:test';
import { alertRecipients, alertSmsText, beginSos, emergencyCallNumber, sendToContacts, unsentRecipients, waitForServerSms } from '../src/interface/logic/emergency.ts';
import { emptyProfile } from '../src/interface/logic/profile.ts';

const profile = {
  ...emptyProfile,
  fullName: 'Yassine Bensmida',
  plate: '12345-A-6',
  emergencyNumber: '07 00 00 00 09',
  contacts: [
    { name: 'Fati', phone: '06 00 00 00 01' },
    { name: '', phone: '' },
    { name: 'Fati bis', phone: '00212 600 000 001' },
    { name: 'Houssam', phone: '+212 600 000 002' },
  ],
};

test('SMS go to each filled-in contact once, numbers cleaned up', () => {
  assert.deepEqual(alertRecipients(profile), ['+212600000001', '+212600000002']);
  assert.deepEqual(alertRecipients(emptyProfile), []);
});

test('the SMS names the driver and links to the exact crash position', () => {
  const text = alertSmsText(profile, {
    severity: 'severe', detectedAt: new Date(2026, 11, 29, 14, 5).getTime(),
    location: { latitude: 33.573104, longitude: -7.589843 },
  });
  assert.match(text, /Yassine Bensmida \(12345-A-6\) a 14h05/);
  assert.match(text, /https:\/\/maps\.google\.com\/\?q=33\.57310,-7\.58984/);
  // Deux SMS au plus, même avec un nom long.
  assert.ok(text.length <= 306, `${text.length} characters`);
});

test('without GPS the SMS says so instead of inventing a position', () => {
  const text = alertSmsText({ ...profile, plate: '' }, { severity: 'severe', detectedAt: 0 });
  assert.match(text, /Position inconnue/);
  assert.doesNotMatch(text, /maps\.google/);
});

test('the call uses the configured number, independently of the SMS contacts', () => {
  assert.equal(emergencyCallNumber(profile), '0700000009');
  assert.equal(emergencyCallNumber(emptyProfile), undefined);
});

test('SOS dispatches the phone call without waiting for SMS or a trip, including when auto alerts are off', async () => {
  const called: string[] = [];
  let finish!: () => void;
  const attempt = beginSos({ ...profile, autoAlerts: false }, undefined, {
    send: async (recipients, text) => {
      assert.deepEqual(recipients, ['+212600000001', '+212600000002']);
      assert.match(text, /demande d’aide urgente/);
      await new Promise<void>(resolve => { finish = resolve; });
      return { status: 'failed', failed: recipients, sent: [] };
    },
    call: async number => { called.push(number); return 'requested'; },
  });
  assert.deepEqual(called, ['0700000009']);
  assert.equal(await attempt.voice, 'requested');
  finish();
  assert.equal((await attempt.sms).status, 'failed');
});

test('a reachable but stalled server has a bounded wait, and an offline or failed server has none', () => {
  assert.equal(waitForServerSms('pending', false, 30_000, 39_999), true);
  assert.equal(waitForServerSms('sending', false, 30_000, 40_000), false);
  assert.equal(waitForServerSms('pending', true, 30_000, 30_000), false);
  assert.equal(waitForServerSms('failed', false, 30_000, 30_000), false);
});

test('confirmed recipients are skipped and only definite SMS failures are offered a retry', async () => {
  assert.deepEqual(unsentRecipients(alertRecipients(profile), ['0600000001']), ['+212600000002']);
  const result = await sendToContacts(['one', 'two', 'three'], 'SOS', async number => {
    if (number === 'two') throw new Error('Radio refused the message');
    return number === 'one' ? 'sent' : 'unknown';
  });
  assert.deepEqual(result, { status: 'partial', sent: ['one'], failed: ['two'] });
});
