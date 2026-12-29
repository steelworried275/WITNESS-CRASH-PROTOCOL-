import assert from 'node:assert/strict';
import test from 'node:test';
import { sendTwilioSms } from '../backend/supabase/functions/send-alert/delivery.ts';

const config = { sid: 'test-account', token: 'test-token', from: '+212600000001' };
const number = '+212600000002';

test('Twilio rejection, missing credentials and failed message status are not confirmations', async () => {
  assert.deepEqual(await sendTwilioSms(undefined, number, 'test', async () => {
    assert.fail('No network request without credentials');
  }), { retry: false });
  assert.deepEqual(await sendTwilioSms(config, number, 'test', async () => new Response(null, { status: 400 })), { retry: false });
  assert.deepEqual(await sendTwilioSms(config, number, 'test', async () => new Response(null, { status: 503 })), { retry: true });
  assert.deepEqual(await sendTwilioSms(config, number, 'test', async () => Response.json({ sid: 'SMtest', status: 'failed' })), { retry: false });
  assert.deepEqual(await sendTwilioSms(config, number, 'test', async () => Response.json({ sid: 'SMtest', status: 'queued' })), { sid: 'SMtest' });
});
