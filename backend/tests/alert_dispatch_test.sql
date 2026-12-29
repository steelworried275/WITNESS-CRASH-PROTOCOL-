\set ON_ERROR_STOP 1
\set driver '''aaaaaaaa-0000-0000-0000-000000000001'''
\set other '''bbbbbbbb-0000-0000-0000-000000000002'''
\set trip '''11111111-0000-0000-0000-000000000001'''
\set incident '''22222222-0000-0000-0000-000000000011'''
\set failed '''22222222-0000-0000-0000-000000000012'''

CREATE FUNCTION pg_temp.expect(ok BOOLEAN, reason TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %', reason; END IF;
  RAISE NOTICE 'ok: %', reason;
END;
$$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :driver, false);
SELECT save_profile('{"fullName":"Driver","contacts":[{"phone":"0611223344"},{"phone":"00212611223344"},{"phone":"+212600000000"}]}');
SELECT report_incident(:incident, :trip, 'severe');
SELECT report_incident(:failed, :trip, 'severe');

RESET ROLE;
UPDATE incidents SET echeance = now() - interval '1 second' WHERE id IN (:incident, :failed);
SET ROLE service_role;
SELECT pg_temp.expect((SELECT count(*) FROM due_alert_sms()) = 2, 'both incidents are due');
SELECT pg_temp.expect(jsonb_array_length(reserve_alert_sms(:incident)->'recipients') = 2, 'reservation deduplicates phone formats');
SELECT pg_temp.expect(reserve_alert_sms(:incident) IS NULL, 'concurrent worker cannot reserve the same incident');
SELECT pg_temp.expect((SELECT statut FROM incidents WHERE id = :incident) = 'en_attente', 'reservation does not claim SMS success');
SELECT record_alert_sms(:incident, 1, '+212611223344', 'SMone');
SELECT pg_temp.expect(finish_alert_sms(:incident, 1, ARRAY['+212611223344', '+212600000000'], true) = 'pending', 'temporary failure is retried');
SELECT pg_temp.expect((SELECT count(*) FROM alertes WHERE incident_id = :incident AND sms_confirmed) = 1, 'only accepted SMS are recorded');

RESET ROLE;
UPDATE incidents SET sms_retry_at = now() - interval '1 second' WHERE id = :incident;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :other, false);
DO $$
BEGIN
  PERFORM confirm_phone_sms('22222222-0000-0000-0000-000000000011', ARRAY['+212600000000']);
  RAISE EXCEPTION 'driver B should not confirm an SMS for driver A';
EXCEPTION WHEN no_data_found THEN NULL;
END;
$$;
SELECT set_config('request.jwt.claim.sub', :driver, false);
SELECT confirm_phone_sms(:incident, ARRAY['+212600000000', '+212699900000']);
SELECT confirm_phone_sms(:incident, ARRAY['+212600000000']);

RESET ROLE;
SET ROLE service_role;
SELECT pg_temp.expect(jsonb_array_length(reserve_alert_sms(:incident)->'confirmed') = 2, 'retry skips recipients confirmed by either channel');
SELECT pg_temp.expect(finish_alert_sms(:incident, 2, ARRAY['+212611223344', '+212600000000'], false) = 'accepted', 'only actual confirmations complete the job');
SELECT reserve_alert_sms(:failed);
SELECT pg_temp.expect(finish_alert_sms(:failed, 1, ARRAY['+212611223344', '+212600000000'], false) = 'failed', 'zero confirmed SMS is a failure');
SELECT pg_temp.expect((SELECT statut FROM incidents WHERE id = :failed) = 'en_attente', 'failed job never marks alert sent');
SELECT pg_temp.expect((SELECT count(*) FROM due_alert_sms()) = 0, 'terminal jobs leave the queue');

RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :driver, false);
SELECT pg_temp.expect(get_incident(:incident)->>'smsStatus' = 'accepted', 'mobile ticket reflects confirmed SMS');
SELECT pg_temp.expect(get_incident(:failed)->>'status' = 'alert_failed', 'mobile ticket exposes failure');
RESET ROLE;
