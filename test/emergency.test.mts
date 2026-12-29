import assert from 'node:assert/strict';
import test from 'node:test';
import { alertRecipients, alertSmsText, autoCallTarget, phoneMoved } from '../src/interface/logic/emergency.ts';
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

test('picking up the phone cancels the call; a phone lying still does not', () => {
  const still = { x: 0, y: 0, z: 1 };
  assert.equal(phoneMoved(still, { x: 0.05, y: -0.04, z: 1.03 }), false);
  assert.equal(phoneMoved(still, { x: 0.4, y: 0.2, z: 0.8 }), true);
});
