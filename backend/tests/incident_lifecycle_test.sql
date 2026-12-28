\set ON_ERROR_STOP 1
\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set B '''bbbbbbbb-0000-0000-0000-000000000002'''
INSERT INTO auth.users VALUES (:A), (:B);

CREATE FUNCTION pg_temp.as_user(u TEXT) RETURNS VOID LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', u, false) $$;
CREATE FUNCTION pg_temp.expect(ok BOOLEAN, what TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN IF NOT ok THEN RAISE EXCEPTION 'FAILED: %', what; END IF; RAISE NOTICE 'ok: %', what; END $$;
CREATE FUNCTION pg_temp.fails(q TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN false; EXCEPTION WHEN OTHERS THEN RETURN true; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated, anon;

-- Driver A
SET ROLE authenticated; SELECT pg_temp.as_user(:A);
SELECT save_profile('{"fullName":"Yassine","phone":"+212600000000","plate":"ABC-123","insurer":"Wafa","policyNumber":"P1","emergencyNumber":"0600000000","contacts":[{"name":"Sara","phone":"0611223344"},{"name":"","phone":""}]}');
SELECT pg_temp.expect((SELECT count(*) FROM contacts_urgence) = 1, 'profile saved, empty contact skipped');
SELECT pg_temp.expect((SELECT role FROM conducteurs) = 'driver', 'new profile is a driver');
SELECT pg_temp.expect(pg_temp.fails($$UPDATE conducteurs SET role = 'insurer'$$), 'driver cannot make itself insurer');
SELECT start_trip('11111111-0000-0000-0000-000000000001'); SELECT start_trip('11111111-0000-0000-0000-000000000001');
INSERT INTO battements (trajet_id, latitude, longitude, vitesse, batterie) VALUES ('11111111-0000-0000-0000-000000000001', 33.57, -7.59, 50, 80);
INSERT INTO battements (trajet_id, vitesse, batterie) VALUES ('11111111-0000-0000-0000-000000000001', 50, 79);

-- Severe crash
SELECT pg_temp.expect((report_incident('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'severe', now(), 7, 50, NULL, NULL, -5))->>'status' = 'countdown', 'severe report starts the countdown');
SELECT pg_temp.expect(((t->>'deadlineAt')::bigint - (t->>'serverNow')::bigint) BETWEEN 29000 AND 30000, 'deadline is 30 s on the server clock')
  FROM (SELECT report_incident('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'severe') t) x;
SELECT pg_temp.expect((SELECT count(*) FROM incidents) = 1, 'report is idempotent');
SELECT pg_temp.expect(pg_temp.fails($$UPDATE incidents SET statut = 'annule'$$) OR (SELECT statut FROM incidents) = 'en_attente', 'driver cannot write incidents directly');
SELECT pg_temp.expect(pg_temp.fails($$INSERT INTO alertes (incident_id, destinataire, canal, envoyee_par) VALUES ('22222222-0000-0000-0000-000000000001','x','SMS','serveur')$$), 'driver cannot fake an alert record');

-- AI escalation only shortens
SELECT pg_temp.expect((t->>'priority') = 'high' AND ((t->>'deadlineAt')::bigint - (t->>'serverNow')::bigint) <= 10000, 'unresponsive occupant shortens to 10 s, high priority')
  FROM (SELECT escalate_incident('22222222-0000-0000-0000-000000000001', '{"unresponsive":true}') t) x;
SELECT pg_temp.expect((SELECT echeance FROM incidents) = (SELECT echeance FROM incidents), 'noop');
RESET ROLE; UPDATE incidents SET echeance = now() + interval '3 seconds'; SET ROLE authenticated; SELECT pg_temp.as_user(:A);
SELECT pg_temp.expect(((t->>'deadlineAt')::bigint - (t->>'serverNow')::bigint) <= 3000, 'escalation never extends the deadline')
  FROM (SELECT escalate_incident('22222222-0000-0000-0000-000000000001', '{"unresponsive":true}') t) x;

-- Driver B can't see or touch A's incident
SELECT pg_temp.as_user(:B);
SELECT pg_temp.expect((SELECT count(*) FROM incidents) = 0, 'driver B cannot read A''s incidents');
SELECT pg_temp.expect(pg_temp.fails($$SELECT cancel_incident('22222222-0000-0000-0000-000000000001')$$), 'driver B cannot cancel A''s incident');
SELECT pg_temp.expect(pg_temp.fails($$SELECT report_incident('22222222-0000-0000-0000-000000000001','11111111-0000-0000-0000-000000000001','severe')$$), 'driver B cannot hijack A''s incident id');

-- Deadline passes: cancel refused even before the server has sent the alert
RESET ROLE; UPDATE incidents SET echeance = now() - interval '1 second'; SET ROLE authenticated; SELECT pg_temp.as_user(:A);
SELECT pg_temp.expect(pg_temp.fails($$SELECT cancel_incident('22222222-0000-0000-0000-000000000001')$$), 'cancel refused after the deadline');
SELECT pg_temp.expect(pg_temp.fails($$SELECT claim_due_alerts()$$), 'drivers cannot run the alert job');

-- Server job sends it
RESET ROLE; SET ROLE service_role;
SELECT pg_temp.expect(count(*) = 1 AND bool_and(jsonb_array_length(contacts) = 1) AND bool_and(latitude = 33.57) AND bool_and(priorite = 'haute'),
  'job claims the due alert with contacts, last known position and priority') FROM claim_due_alerts();
SELECT pg_temp.expect((SELECT count(*) FROM claim_due_alerts()) = 0, 'job never sends the same alert twice');
RESET ROLE; SET ROLE authenticated; SELECT pg_temp.as_user(:A);
SELECT pg_temp.expect(get_incident('22222222-0000-0000-0000-000000000001')->>'status' = 'alert_sent', 'ticket shows alert_sent');

-- Cancel before deadline
SELECT report_incident('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'severe');
SELECT pg_temp.expect(cancel_incident('22222222-0000-0000-0000-000000000002')->>'status' = 'cancelled', 'Je vais bien cancels before the deadline');
RESET ROLE; UPDATE incidents SET echeance = now() - interval '1 second' WHERE id = '22222222-0000-0000-0000-000000000002'; SET ROLE service_role;
SELECT pg_temp.expect((SELECT count(*) FROM claim_due_alerts()) = 0, 'a cancelled incident is never alerted');

-- Minor: claim and dismiss, offline trip creation
RESET ROLE; SET ROLE authenticated; SELECT pg_temp.as_user(:A);
SELECT pg_temp.expect((report_incident('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000009', 'minor'))->>'status' = 'awaiting_driver', 'minor waits for the driver; unknown trip created on the fly');
SELECT pg_temp.expect(submit_claim('22222222-0000-0000-0000-000000000003', true)->>'status' = 'claim_sent', 'claim sent after confirmation');
SELECT pg_temp.expect((SELECT demande_depannage FROM sinistres WHERE incident_id = '22222222-0000-0000-0000-000000000003'), 'tow request stored');
SELECT report_incident('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000001', 'minor');
SELECT pg_temp.expect(dismiss_incident('22222222-0000-0000-0000-000000000004')->>'status' = 'dismissed', 'minor dismissed');
SELECT pg_temp.expect((SELECT count(*) FROM sinistres WHERE incident_id = '22222222-0000-0000-0000-000000000004') = 0, 'no claim without confirmation (RG03)');
SELECT end_trip('11111111-0000-0000-0000-000000000001');

-- Anonymous caller (no sign-in)
RESET ROLE; SET ROLE anon; SELECT pg_temp.as_user('');
SELECT pg_temp.expect(pg_temp.fails($$SELECT report_incident(gen_random_uuid(), gen_random_uuid(), 'severe')$$), 'anon cannot report');
RESET ROLE;
