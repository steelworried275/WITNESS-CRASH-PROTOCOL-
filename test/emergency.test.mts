import assert from 'node:assert/strict';
import test from 'node:test';
import { alertRecipients, alertSmsText, autoCallTarget, callMessage, mergeSmsStatus, smsSummary } from '../src/interface/logic/emergency.ts';
import { emptyProfile } from '../src/interface/logic/profile.ts';

const profile = {
  ...emptyProfile,
  fullName: 'Yassine Bensmida',
  plate: '12345-A-6',
  contacts: [
    { name: 'Fati', phone: '06 00 00 00 01' },
    { name: '', phone: '' },
    { name: 'Fati bis', phone: '0600000001' },
    { name: 'Houssam', phone: '+212 600 000 002' },
  ],
};

test('SMS go to each filled-in contact once, numbers cleaned up', () => {
  assert.deepEqual(alertRecipients(profile), ['0600000001', '+212600000002']);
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

test('the automatic call goes to the first contact with a number', () => {
  assert.deepEqual(autoCallTarget(profile), { name: 'Fati', phone: '0600000001' });
  assert.equal(autoCallTarget(emptyProfile), undefined);
});

test('an SMS status never goes backwards, but a failed send can be retried', () => {
  assert.equal(mergeSmsStatus('delivered', 'sent'), 'delivered');
  assert.equal(mergeSmsStatus('sent', 'delivered'), 'delivered');
  assert.equal(mergeSmsStatus('retrying', 'failed'), 'failed');
  assert.equal(mergeSmsStatus('failed', 'retrying'), 'failed');
  assert.equal(mergeSmsStatus(undefined, 'sending'), 'sending');
});

test('the alert screen knows how many contacts were reached', () => {
  assert.deepEqual(smsSummary({ a: 'delivered', b: 'sent', c: 'retrying', d: 'failed' }), {
    total: 4, reached: 2, pending: 1, failed: 1,
  });
});

test('the spoken message names the driver and points to the SMS', () => {
  assert.match(callMessage(profile), /Yassine Bensmida a eu un accident grave/);
  assert.match(callMessage(profile), /SMS/);
});
