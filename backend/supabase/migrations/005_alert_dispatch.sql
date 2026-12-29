-- Le statut d'alerte repose sur les envois acceptés, avec une réservation courte par incident.
ALTER TABLE public.incidents
  ADD COLUMN IF NOT EXISTS sms_status TEXT CHECK (sms_status IN ('pending', 'sending', 'accepted', 'partial', 'failed')),
  ADD COLUMN IF NOT EXISTS sms_attempt INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sms_retry_at TIMESTAMPTZ;

ALTER TABLE public.alertes
  ADD COLUMN IF NOT EXISTS sms_confirmed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS provider_sid TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_alertes_confirmed_recipient
  ON public.alertes (incident_id, destinataire) WHERE sms_confirmed;

CREATE OR REPLACE FUNCTION public.witness_sms_number(p_value TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  WITH cleaned AS (
    SELECT regexp_replace(btrim(p_value), '[^0-9]', '', 'g') AS digits,
           left(btrim(p_value), 1) = '+' AS international
  )
  SELECT CASE
    WHEN digits !~ '^[0-9]{7,15}$' AND NOT (digits ~ '^00[1-9][0-9]{7,14}$' AND NOT international) THEN NULL
    WHEN international THEN '+' || digits
    WHEN digits ~ '^00[1-9][0-9]{7,14}$' THEN '+' || substr(digits, 3)
    WHEN digits ~ '^0[5-7][0-9]{8}$' THEN '+212' || substr(digits, 2)
    ELSE digits
  END FROM cleaned;
$$;

CREATE OR REPLACE FUNCTION public.witness_ticket(p_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', i.id,
    'severity', CASE WHEN i.gravite = 'grave' THEN 'severe' ELSE 'minor' END,
    'status', CASE
      WHEN i.declaration = 'declaree' THEN 'claim_sent'
      WHEN i.declaration = 'ignoree' THEN 'dismissed'
      WHEN i.statut = 'annule' THEN 'cancelled'
      WHEN i.statut = 'alerte_envoyee' THEN 'alert_sent'
      WHEN i.sms_status = 'failed' THEN 'alert_failed'
      WHEN i.statut = 'en_attente' AND i.gravite = 'grave' THEN 'countdown'
      WHEN i.statut = 'en_attente' THEN 'awaiting_driver'
      ELSE 'dismissed'
    END,
    'priority', CASE WHEN i.priorite = 'haute' THEN 'high' ELSE 'normal' END,
    'deadlineAt', public.witness_ms(i.echeance),
    'serverNow', public.witness_ms(clock_timestamp()),
    'alertSentAt', public.witness_ms(i.alerte_envoyee_le),
    'smsStatus', CASE
      WHEN i.sms_status = 'sending' AND i.sms_attempt >= 3 AND i.sms_retry_at <= now() THEN 'failed'
      WHEN i.sms_status IS NOT NULL THEN i.sms_status
      WHEN i.statut = 'en_attente' AND i.gravite = 'grave' THEN 'pending'
    END,
    'smsRecipients', coalesce((SELECT jsonb_agg(a.destinataire) FROM public.alertes a
      WHERE a.incident_id = i.id AND a.sms_confirmed), '[]'::jsonb)
  ) FROM public.incidents i WHERE i.id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.cancel_incident(p_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inc public.incidents := public.witness_own_incident(p_id);
BEGIN
  IF inc.gravite = 'grave' AND inc.statut IN ('en_attente', 'alerte_envoyee') THEN
    IF inc.echeance <= now() OR inc.statut = 'alerte_envoyee' THEN
      RAISE EXCEPTION 'Le délai d’annulation de l’alerte est dépassé.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.incidents SET statut = 'annule' WHERE id = p_id;
  END IF;
  RETURN public.witness_ticket(p_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.due_alert_sms()
RETURNS TABLE (incident_id UUID) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.id FROM public.incidents i
  WHERE i.gravite = 'grave' AND i.statut = 'en_attente'
    AND i.echeance BETWEEN now() - interval '10 minutes' AND now()
    AND coalesce(i.sms_status, 'pending') IN ('pending', 'sending')
    AND i.sms_attempt < 3 AND coalesce(i.sms_retry_at, now()) <= now()
  ORDER BY i.echeance LIMIT 12;
$$;

CREATE OR REPLACE FUNCTION public.reserve_alert_sms(p_id UUID)
RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH reserved AS (
    UPDATE public.incidents i
    SET sms_status = 'sending', sms_attempt = i.sms_attempt + 1, sms_retry_at = now() + interval '30 seconds'
    WHERE i.id = p_id AND i.gravite = 'grave' AND i.statut = 'en_attente'
      AND i.echeance BETWEEN now() - interval '10 minutes' AND now()
      AND coalesce(i.sms_status, 'pending') IN ('pending', 'sending')
      AND i.sms_attempt < 3 AND coalesce(i.sms_retry_at, now()) <= now()
    RETURNING i.*
  )
  SELECT jsonb_build_object(
    'attempt', r.sms_attempt, 'priority', r.priorite, 'driver', c.nom,
    'latitude', coalesce(r.latitude, b.latitude), 'longitude', coalesce(r.longitude, b.longitude),
    'recipients', coalesce((SELECT jsonb_agg(DISTINCT public.witness_sms_number(u.telephone))
      FROM public.contacts_urgence u WHERE u.conducteur_id = c.id AND public.witness_sms_number(u.telephone) IS NOT NULL), '[]'::jsonb),
    'confirmed', coalesce((SELECT jsonb_agg(a.destinataire) FROM public.alertes a
      WHERE a.incident_id = r.id AND a.sms_confirmed), '[]'::jsonb)
  ) FROM reserved r
  JOIN public.trajets t ON t.id = r.trajet_id
  JOIN public.conducteurs c ON c.id = t.conducteur_id
  LEFT JOIN LATERAL (
    SELECT h.latitude, h.longitude FROM public.battements h
    WHERE h.trajet_id = t.id AND h.latitude IS NOT NULL AND h.longitude IS NOT NULL
    ORDER BY h.horodatage DESC LIMIT 1
  ) b ON true;
$$;

CREATE OR REPLACE FUNCTION public.record_alert_sms(p_id UUID, p_attempt INTEGER, p_number TEXT, p_sid TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.alertes (incident_id, destinataire, canal, priorite, envoyee_par, sms_confirmed, provider_sid)
  SELECT i.id, p_number, 'SMS', i.priorite, 'serveur', true, p_sid
  FROM public.incidents i WHERE i.id = p_id AND i.sms_attempt = p_attempt AND i.sms_status = 'sending'
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_phone_sms(p_id UUID, p_recipients TEXT[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inc public.incidents := public.witness_own_incident(p_id);
BEGIN
  IF inc.gravite <> 'grave' OR inc.statut = 'annule' THEN RETURN; END IF;
  INSERT INTO public.alertes (incident_id, destinataire, canal, priorite, envoyee_par, sms_confirmed)
  SELECT DISTINCT inc.id, public.witness_sms_number(c.telephone), 'SMS', inc.priorite, 'telephone', true
  FROM public.trajets t JOIN public.contacts_urgence c ON c.conducteur_id = t.conducteur_id
  WHERE t.id = inc.trajet_id AND public.witness_sms_number(c.telephone) = ANY(p_recipients)
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_alert_sms(p_id UUID, p_attempt INTEGER, p_recipients TEXT[], p_retry BOOLEAN)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  confirmed INTEGER;
  result TEXT;
BEGIN
  PERFORM 1 FROM public.incidents i WHERE i.id = p_id AND i.sms_attempt = p_attempt AND i.sms_status = 'sending' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*) INTO confirmed FROM public.alertes
  WHERE incident_id = p_id AND sms_confirmed AND destinataire = ANY(p_recipients);
  result := CASE WHEN confirmed > 0 AND confirmed = cardinality(p_recipients) THEN 'accepted'
    WHEN p_retry AND p_attempt < 3 THEN 'pending'
    WHEN confirmed > 0 THEN 'partial' ELSE 'failed' END;
  UPDATE public.incidents SET sms_status = result,
    sms_retry_at = CASE WHEN result = 'pending' THEN now() + interval '10 seconds' END,
    statut = CASE WHEN result IN ('accepted', 'partial') THEN 'alerte_envoyee' ELSE statut END,
    alerte_envoyee_le = CASE WHEN result IN ('accepted', 'partial') THEN now() ELSE alerte_envoyee_le END
  WHERE id = p_id;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_due_alerts() FROM service_role;
REVOKE ALL ON FUNCTION public.due_alert_sms(), public.reserve_alert_sms(UUID),
  public.record_alert_sms(UUID, INTEGER, TEXT, TEXT), public.finish_alert_sms(UUID, INTEGER, TEXT[], BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.due_alert_sms(), public.reserve_alert_sms(UUID),
  public.record_alert_sms(UUID, INTEGER, TEXT, TEXT), public.finish_alert_sms(UUID, INTEGER, TEXT[], BOOLEAN) TO service_role;
REVOKE ALL ON FUNCTION public.confirm_phone_sms(UUID, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_phone_sms(UUID, TEXT[]) TO authenticated;
