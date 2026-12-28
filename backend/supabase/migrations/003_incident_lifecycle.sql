-- WITNESS · 003 : cycle de vie des incidents côté serveur (contrat IncidentApi)
-- À exécuter dans Supabase > SQL Editor, APRÈS 001 et 002.
--
-- Ce fichier applique le cahier des charges côté base :
--  - RG04 / RG05 : le compte à rebours de 30 s est tenu par le serveur ; à l'échéance, c'est
--    le serveur qui envoie l'alerte (voir 004_schedule.sql et la fonction dead-mans-switch),
--    même si le téléphone est détruit.
--  - RG01 : une observation de l'IA peut seulement raccourcir l'échéance (10 s au plus).
--  - RG03 : une déclaration de sinistre n'existe qu'après confirmation du conducteur.
--  - Sécurité : les conducteurs ne peuvent plus écrire directement dans incidents, alertes
--    et sinistres. Toutes les écritures passent par les fonctions ci-dessous, qui vérifient
--    que l'incident appartient bien à l'appelant.

-- 1. Ajustements du schéma ------------------------------------------------------------------

-- L'application ne demande pas la marque ni le modèle (profil F01).
ALTER TABLE public.vehicules ALTER COLUMN marque DROP NOT NULL;
ALTER TABLE public.vehicules ALTER COLUMN modele DROP NOT NULL;

-- Un battement sans position GPS reste utile (preuve de vie du téléphone, F10).
ALTER TABLE public.battements ALTER COLUMN latitude DROP NOT NULL;
ALTER TABLE public.battements ALTER COLUMN longitude DROP NOT NULL;

ALTER TABLE public.incidents
  ADD COLUMN IF NOT EXISTS echeance TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS priorite TEXT NOT NULL DEFAULT 'normale',
  ADD COLUMN IF NOT EXISTS vitesse_avant DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS recu_le TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS alerte_envoyee_le TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS declaration TEXT;

ALTER TABLE public.incidents DROP CONSTRAINT IF EXISTS incidents_priorite_check;
ALTER TABLE public.incidents ADD CONSTRAINT incidents_priorite_check
  CHECK (priorite IN ('normale', 'haute'));
ALTER TABLE public.incidents DROP CONSTRAINT IF EXISTS incidents_declaration_check;
ALTER TABLE public.incidents ADD CONSTRAINT incidents_declaration_check
  CHECK (declaration IS NULL OR declaration IN ('declaree', 'ignoree'));

CREATE INDEX IF NOT EXISTS idx_incidents_echeance
  ON public.incidents(echeance) WHERE statut = 'en_attente' AND gravite = 'grave';

-- 2. Écritures directes retirées aux conducteurs -------------------------------------------

DROP POLICY IF EXISTS "Drivers manage own incidents" ON public.incidents;
DROP POLICY IF EXISTS "Drivers read own incidents" ON public.incidents;
CREATE POLICY "Drivers read own incidents" ON public.incidents
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.trajets t WHERE t.id = trajet_id AND t.conducteur_id = auth.uid()));

DROP POLICY IF EXISTS "Drivers insert own alertes" ON public.alertes;

DROP POLICY IF EXISTS "Drivers manage own sinistres" ON public.sinistres;
DROP POLICY IF EXISTS "Drivers read own sinistres" ON public.sinistres;
CREATE POLICY "Drivers read own sinistres" ON public.sinistres
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
    WHERE i.id = incident_id AND t.conducteur_id = auth.uid()
  ));

DROP POLICY IF EXISTS "Insurers update sinistres status" ON public.sinistres;
CREATE POLICY "Insurers update sinistres status" ON public.sinistres
  FOR UPDATE TO authenticated
  USING (public.is_insurer()) WITH CHECK (public.is_insurer());

-- 3. Réponse commune : le « ticket » du contrat IncidentApi --------------------------------

CREATE OR REPLACE FUNCTION public.witness_ms(t TIMESTAMPTZ)
RETURNS BIGINT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t IS NULL THEN NULL ELSE (extract(epoch FROM t) * 1000)::BIGINT END;
$$;

CREATE OR REPLACE FUNCTION public.witness_ticket(p_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', i.id,
    'severity', CASE WHEN i.gravite = 'grave' THEN 'severe' ELSE 'minor' END,
    'status', CASE
      WHEN i.declaration = 'declaree' THEN 'claim_sent'
      WHEN i.declaration = 'ignoree' THEN 'dismissed'
      WHEN i.statut = 'annule' THEN 'cancelled'
      WHEN i.statut = 'alerte_envoyee' THEN 'alert_sent'
      WHEN i.statut = 'en_attente' AND i.gravite = 'grave' THEN 'countdown'
      WHEN i.statut = 'en_attente' THEN 'awaiting_driver'
      ELSE 'dismissed'
    END,
    'priority', CASE WHEN i.priorite = 'haute' THEN 'high' ELSE 'normal' END,
    'deadlineAt', public.witness_ms(i.echeance),
    'serverNow', public.witness_ms(clock_timestamp()),
    'alertSentAt', public.witness_ms(i.alerte_envoyee_le)
  )
  FROM public.incidents i
  WHERE i.id = p_id;
$$;

-- Incident de l'appelant, verrouillé pour la suite de la transaction.
CREATE OR REPLACE FUNCTION public.witness_own_incident(p_id UUID)
RETURNS public.incidents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  owned public.incidents;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Connexion requise.' USING ERRCODE = '28000';
  END IF;
  SELECT i.* INTO owned
  FROM public.incidents i
  JOIN public.trajets t ON t.id = i.trajet_id
  WHERE i.id = p_id AND t.conducteur_id = auth.uid()
  FOR UPDATE OF i;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Incident inconnu.' USING ERRCODE = 'P0002';
  END IF;
  RETURN owned;
END;
$$;

-- 4. Profil et trajets (F01, F02, F10) -------------------------------------------------------

-- Enregistre le profil saisi dans l'application : conducteur, véhicule, contacts d'urgence.
CREATE OR REPLACE FUNCTION public.save_profile(p_profile JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me UUID := auth.uid();
  contact JSONB;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'Connexion requise.' USING ERRCODE = '28000';
  END IF;

  INSERT INTO public.conducteurs (id, nom, telephone, numero_urgence)
  VALUES (
    me,
    coalesce(nullif(p_profile->>'fullName', ''), 'Conducteur'),
    coalesce(p_profile->>'phone', ''),
    coalesce(p_profile->>'emergencyNumber', '')
  )
  ON CONFLICT (id) DO UPDATE SET
    nom = EXCLUDED.nom,
    telephone = EXCLUDED.telephone,
    numero_urgence = EXCLUDED.numero_urgence;

  DELETE FROM public.vehicules WHERE conducteur_id = me;
  IF coalesce(p_profile->>'plate', '') <> '' THEN
    INSERT INTO public.vehicules (conducteur_id, immatriculation, assureur, numero_police)
    VALUES (me, p_profile->>'plate', nullif(p_profile->>'insurer', ''), nullif(p_profile->>'policyNumber', ''));
  END IF;

  DELETE FROM public.contacts_urgence WHERE conducteur_id = me;
  FOR contact IN SELECT * FROM jsonb_array_elements(coalesce(p_profile->'contacts', '[]'::jsonb)) LOOP
    IF coalesce(contact->>'phone', '') <> '' THEN
      INSERT INTO public.contacts_urgence (conducteur_id, nom, telephone)
      VALUES (me, coalesce(nullif(contact->>'name', ''), 'Contact'), contact->>'phone');
    END IF;
  END LOOP;
END;
$$;

-- Crée le trajet s'il n'existe pas encore (appel répété sans effet).
CREATE OR REPLACE FUNCTION public.start_trip(p_trip UUID, p_started_at TIMESTAMPTZ DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me UUID := auth.uid();
  owner UUID;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'Connexion requise.' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conducteurs WHERE id = me) THEN
    RAISE EXCEPTION 'Profil conducteur manquant.' USING ERRCODE = 'P0002';
  END IF;
  SELECT conducteur_id INTO owner FROM public.trajets WHERE id = p_trip;
  IF owner IS NULL THEN
    INSERT INTO public.trajets (id, conducteur_id, debut)
    VALUES (p_trip, me, least(coalesce(p_started_at, now()), now()));
  ELSIF owner <> me THEN
    RAISE EXCEPTION 'Trajet inconnu.' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.end_trip(p_trip UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.trajets SET fin = now(), statut = 'termine'
  WHERE id = p_trip AND conducteur_id = auth.uid() AND fin IS NULL;
$$;

-- 5. Cycle de vie d'un incident (contrat IncidentApi) ----------------------------------------

-- Signale la détection. Idempotent : le même identifiant renvoie l'incident existant
-- sans relancer le compte à rebours.
CREATE OR REPLACE FUNCTION public.report_incident(
  p_id UUID,
  p_trip UUID,
  p_severity TEXT,
  p_detected_at TIMESTAMPTZ DEFAULT NULL,
  p_peak_g DOUBLE PRECISION DEFAULT NULL,
  p_speed_before_kmh DOUBLE PRECISION DEFAULT NULL,
  p_latitude DOUBLE PRECISION DEFAULT NULL,
  p_longitude DOUBLE PRECISION DEFAULT NULL,
  p_sound_db DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me UUID := auth.uid();
  owner UUID;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'Connexion requise.' USING ERRCODE = '28000';
  END IF;
  IF p_severity NOT IN ('minor', 'severe') THEN
    RAISE EXCEPTION 'Gravité invalide : %', p_severity USING ERRCODE = '22023';
  END IF;

  SELECT t.conducteur_id INTO owner
  FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
  WHERE i.id = p_id;
  IF owner IS NOT NULL THEN
    IF owner <> me THEN
      RAISE EXCEPTION 'Incident inconnu.' USING ERRCODE = 'P0002';
    END IF;
    RETURN public.witness_ticket(p_id);
  END IF;

  -- Le trajet a pu ne pas être enregistré (téléphone hors connexion au départ).
  PERFORM public.start_trip(p_trip, p_detected_at);

  INSERT INTO public.incidents (
    id, trajet_id, horodatage, gravite, intensite_choc, niveau_sonore, vitesse_avant,
    latitude, longitude, statut, echeance
  ) VALUES (
    p_id, p_trip, least(coalesce(p_detected_at, now()), now()),
    CASE WHEN p_severity = 'severe' THEN 'grave' ELSE 'mineur' END,
    p_peak_g, p_sound_db, p_speed_before_kmh, p_latitude, p_longitude, 'en_attente',
    CASE WHEN p_severity = 'severe' THEN now() + interval '30 seconds' END
  );
  RETURN public.witness_ticket(p_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_incident(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.witness_own_incident(p_id);
  RETURN public.witness_ticket(p_id);
END;
$$;

-- « Je vais bien » : refusé dès que l'échéance est passée, même si le serveur n'a pas
-- encore fini d'envoyer l'alerte.
CREATE OR REPLACE FUNCTION public.cancel_incident(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inc public.incidents := public.witness_own_incident(p_id);
BEGIN
  IF inc.statut = 'en_attente' AND inc.gravite = 'grave' THEN
    IF inc.echeance <= now() THEN
      RAISE EXCEPTION 'L’alerte a déjà été envoyée.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.incidents SET statut = 'annule' WHERE id = p_id;
  ELSIF inc.statut = 'alerte_envoyee' THEN
    RAISE EXCEPTION 'L’alerte a déjà été envoyée.' USING ERRCODE = 'P0001';
  END IF;
  RETURN public.witness_ticket(p_id);
END;
$$;

-- RG01 : l'IA ne peut que rapprocher l'alerte, jamais l'éloigner ni l'annuler.
CREATE OR REPLACE FUNCTION public.escalate_incident(p_id UUID, p_observation JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inc public.incidents := public.witness_own_incident(p_id);
BEGIN
  IF inc.statut = 'en_attente' AND inc.gravite = 'grave' AND inc.echeance > now()
     AND coalesce((p_observation->>'unresponsive')::BOOLEAN, false) THEN
    UPDATE public.incidents
    SET echeance = least(echeance, now() + interval '10 seconds'),
        priorite = 'haute',
        score_urgence = 1
    WHERE id = p_id;
  END IF;
  RETURN public.witness_ticket(p_id);
END;
$$;

-- RG03 : déclaration de sinistre, uniquement sur demande du conducteur.
CREATE OR REPLACE FUNCTION public.submit_claim(p_id UUID, p_tow_truck BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inc public.incidents := public.witness_own_incident(p_id);
BEGIN
  IF inc.statut = 'en_attente' AND inc.gravite = 'grave' THEN
    RAISE EXCEPTION 'Le compte à rebours est encore en cours.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.sinistres (incident_id, demande_depannage)
  VALUES (p_id, coalesce(p_tow_truck, false))
  ON CONFLICT (incident_id) DO UPDATE
    SET demande_depannage = EXCLUDED.demande_depannage, updated_at = now();
  UPDATE public.incidents
  SET declaration = 'declaree',
      statut = CASE WHEN gravite = 'mineur' THEN 'clos' ELSE statut END
  WHERE id = p_id;
  RETURN public.witness_ticket(p_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.dismiss_incident(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inc public.incidents := public.witness_own_incident(p_id);
BEGIN
  IF inc.statut = 'en_attente' AND inc.gravite = 'mineur' THEN
    UPDATE public.incidents SET statut = 'clos', declaration = 'ignoree' WHERE id = p_id;
  END IF;
  RETURN public.witness_ticket(p_id);
END;
$$;

-- 6. Échéances passées : appelée par la fonction dead-mans-switch (clé service_role) ---------

-- Marque « alerte envoyée » chaque accident grave dont l'échéance est passée et renvoie de
-- quoi prévenir ses contacts. SKIP LOCKED : deux passages simultanés ne traitent jamais
-- le même incident.
CREATE OR REPLACE FUNCTION public.claim_due_alerts()
RETURNS TABLE (
  incident_id UUID,
  priorite TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  conducteur TEXT,
  contacts JSONB
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH due AS (
    SELECT i.id
    FROM public.incidents i
    WHERE i.gravite = 'grave' AND i.statut = 'en_attente' AND i.echeance <= now()
    ORDER BY i.echeance
    LIMIT 50
    FOR UPDATE SKIP LOCKED
  ), marked AS (
    UPDATE public.incidents i
    SET statut = 'alerte_envoyee', alerte_envoyee_le = now()
    FROM due
    WHERE i.id = due.id
    RETURNING i.id, i.priorite, i.latitude, i.longitude, i.trajet_id
  )
  SELECT
    m.id,
    m.priorite,
    -- Sans position à la détection : dernier battement connu du trajet.
    coalesce(m.latitude, (SELECT b.latitude FROM public.battements b
      WHERE b.trajet_id = m.trajet_id AND b.latitude IS NOT NULL ORDER BY b.horodatage DESC LIMIT 1)),
    coalesce(m.longitude, (SELECT b.longitude FROM public.battements b
      WHERE b.trajet_id = m.trajet_id AND b.longitude IS NOT NULL ORDER BY b.horodatage DESC LIMIT 1)),
    c.nom,
    coalesce((SELECT jsonb_agg(jsonb_build_object('nom', cu.nom, 'telephone', cu.telephone))
              FROM public.contacts_urgence cu WHERE cu.conducteur_id = c.id), '[]'::jsonb)
  FROM marked m
  JOIN public.trajets t ON t.id = m.trajet_id
  JOIN public.conducteurs c ON c.id = t.conducteur_id;
$$;

-- 7. Droits d'exécution ---------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.witness_ticket(UUID) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.witness_own_incident(UUID) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_due_alerts() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_alerts() TO service_role;

REVOKE ALL ON FUNCTION public.save_profile(JSONB) FROM public, anon;
REVOKE ALL ON FUNCTION public.start_trip(UUID, TIMESTAMPTZ) FROM public, anon;
REVOKE ALL ON FUNCTION public.end_trip(UUID) FROM public, anon;
REVOKE ALL ON FUNCTION public.report_incident(UUID, UUID, TEXT, TIMESTAMPTZ, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM public, anon;
REVOKE ALL ON FUNCTION public.get_incident(UUID) FROM public, anon;
REVOKE ALL ON FUNCTION public.cancel_incident(UUID) FROM public, anon;
REVOKE ALL ON FUNCTION public.escalate_incident(UUID, JSONB) FROM public, anon;
REVOKE ALL ON FUNCTION public.submit_claim(UUID, BOOLEAN) FROM public, anon;
REVOKE ALL ON FUNCTION public.dismiss_incident(UUID) FROM public, anon;

GRANT EXECUTE ON FUNCTION public.save_profile(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_trip(UUID, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.end_trip(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_incident(UUID, UUID, TEXT, TIMESTAMPTZ, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_incident(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_incident(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_incident(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_claim(UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dismiss_incident(UUID) TO authenticated;
