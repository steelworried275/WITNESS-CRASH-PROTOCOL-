-- Witness Backend: Initial PostgreSQL Schema, RLS Policies, and Storage Policies
-- Covers the 9 entities from Section 7 of the Cahier des charges.

-- 1. Conducteur (linked to Supabase Auth user)
CREATE TABLE IF NOT EXISTS public.conducteurs (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  telephone TEXT NOT NULL,
  numero_urgence TEXT NOT NULL, -- RG07: configurable, never hardcoded
  role TEXT NOT NULL DEFAULT 'driver' CHECK (role IN ('driver', 'insurer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Véhicule
CREATE TABLE IF NOT EXISTS public.vehicules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conducteur_id UUID NOT NULL REFERENCES public.conducteurs(id) ON DELETE CASCADE,
  immatriculation TEXT NOT NULL,
  marque TEXT NOT NULL,
  modele TEXT NOT NULL,
  assureur TEXT,
  numero_police TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. ContactUrgence
CREATE TABLE IF NOT EXISTS public.contacts_urgence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conducteur_id UUID NOT NULL REFERENCES public.conducteurs(id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  telephone TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Trajet
CREATE TABLE IF NOT EXISTS public.trajets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conducteur_id UUID NOT NULL REFERENCES public.conducteurs(id) ON DELETE CASCADE,
  debut TIMESTAMPTZ NOT NULL DEFAULT now(),
  fin TIMESTAMPTZ,
  statut TEXT NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'termine', 'interrompu'))
);

-- 5. Battement (sent every 30s)
CREATE TABLE IF NOT EXISTS public.battements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trajet_id UUID NOT NULL REFERENCES public.trajets(id) ON DELETE CASCADE,
  horodatage TIMESTAMPTZ NOT NULL DEFAULT now(),
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  vitesse DOUBLE PRECISION,
  batterie INTEGER CHECK (batterie BETWEEN 0 AND 100)
);

-- 6. Incident
CREATE TABLE IF NOT EXISTS public.incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trajet_id UUID NOT NULL REFERENCES public.trajets(id) ON DELETE CASCADE,
  horodatage TIMESTAMPTZ NOT NULL DEFAULT now(),
  gravite TEXT NOT NULL CHECK (gravite IN ('mineur', 'grave')),
  intensite_choc DOUBLE PRECISION,
  niveau_sonore DOUBLE PRECISION,
  score_urgence DOUBLE PRECISION,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  statut TEXT NOT NULL DEFAULT 'en_attente'
    CHECK (statut IN ('en_attente', 'annule', 'alerte_envoyee', 'clos'))
);

-- 7. Clip (rear 60s + front 25s)
CREATE TABLE IF NOT EXISTS public.clips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES public.incidents(id) ON DELETE CASCADE,
  camera TEXT NOT NULL CHECK (camera IN ('avant', 'arriere')),
  chemin_stockage TEXT NOT NULL,
  statut_envoi TEXT NOT NULL DEFAULT 'en_attente'
    CHECK (statut_envoi IN ('en_attente', 'en_cours', 'envoye', 'echec')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Alerte
CREATE TABLE IF NOT EXISTS public.alertes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES public.incidents(id) ON DELETE CASCADE,
  destinataire TEXT NOT NULL,
  canal TEXT NOT NULL CHECK (canal IN ('SMS', 'tableau_de_bord')),
  priorite TEXT NOT NULL DEFAULT 'normale' CHECK (priorite IN ('normale', 'haute')),
  envoyee_par TEXT NOT NULL CHECK (envoyee_par IN ('telephone', 'serveur')),
  horodatage TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9. Sinistre (minor claim + tow request)
CREATE TABLE IF NOT EXISTS public.sinistres (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL UNIQUE REFERENCES public.incidents(id) ON DELETE CASCADE,
  photos TEXT[] NOT NULL DEFAULT '{}',
  demande_depannage BOOLEAN NOT NULL DEFAULT false,
  statut TEXT NOT NULL DEFAULT 'envoye' CHECK (statut IN ('envoye', 'recu', 'traite')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for Dead-Man's Switch & dashboard queries
CREATE INDEX IF NOT EXISTS idx_trajets_conducteur ON public.trajets(conducteur_id);
CREATE INDEX IF NOT EXISTS idx_battements_trajet_time ON public.battements(trajet_id, horodatage DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_gravite_statut ON public.incidents(gravite, statut);
CREATE INDEX IF NOT EXISTS idx_alertes_incident ON public.alertes(incident_id);

-- Enable Row-Level Security on all tables
ALTER TABLE public.conducteurs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacts_urgence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trajets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.battements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alertes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sinistres ENABLE ROW LEVEL SECURITY;

-- Helper function to check if the logged-in user is an authorized insurer (Role 5)
CREATE OR REPLACE FUNCTION public.is_insurer()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conducteurs
    WHERE id = auth.uid() AND role = 'insurer'
  );
$$;

-- RLS Policies
CREATE POLICY "Users manage own profile" ON public.conducteurs
  FOR ALL TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());

CREATE POLICY "Insurers read conducteurs" ON public.conducteurs
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Drivers manage own vehicules" ON public.vehicules
  FOR ALL TO authenticated
  USING (conducteur_id = auth.uid()) WITH CHECK (conducteur_id = auth.uid());

CREATE POLICY "Insurers read vehicules" ON public.vehicules
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Drivers manage own contacts" ON public.contacts_urgence
  FOR ALL TO authenticated
  USING (conducteur_id = auth.uid()) WITH CHECK (conducteur_id = auth.uid());

CREATE POLICY "Drivers manage own trajets" ON public.trajets
  FOR ALL TO authenticated
  USING (conducteur_id = auth.uid()) WITH CHECK (conducteur_id = auth.uid());

CREATE POLICY "Insurers read trajets" ON public.trajets
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Drivers manage own battements" ON public.battements
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.trajets t WHERE t.id = trajet_id AND t.conducteur_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.trajets t WHERE t.id = trajet_id AND t.conducteur_id = auth.uid()));

CREATE POLICY "Insurers read battements" ON public.battements
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Drivers manage own incidents" ON public.incidents
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.trajets t WHERE t.id = trajet_id AND t.conducteur_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.trajets t WHERE t.id = trajet_id AND t.conducteur_id = auth.uid()));

CREATE POLICY "Insurers read incidents" ON public.incidents
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Drivers manage own clips" ON public.clips
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
    WHERE i.id = incident_id AND t.conducteur_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
    WHERE i.id = incident_id AND t.conducteur_id = auth.uid()
  ));

CREATE POLICY "Insurers read clips" ON public.clips
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Drivers read own alertes" ON public.alertes
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
    WHERE i.id = incident_id AND t.conducteur_id = auth.uid()
  ));

CREATE POLICY "Drivers insert own alertes" ON public.alertes
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
    WHERE i.id = incident_id AND t.conducteur_id = auth.uid()
  ));

CREATE POLICY "Insurers read alertes" ON public.alertes
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Drivers manage own sinistres" ON public.sinistres
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
    WHERE i.id = incident_id AND t.conducteur_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.incidents i JOIN public.trajets t ON t.id = i.trajet_id
    WHERE i.id = incident_id AND t.conducteur_id = auth.uid()
  ));

CREATE POLICY "Insurers read sinistres" ON public.sinistres
  FOR SELECT TO authenticated USING (public.is_insurer());

CREATE POLICY "Insurers update sinistres status" ON public.sinistres
  FOR UPDATE TO authenticated USING (public.is_insurer());

-- Private Storage Bucket & Policies (TUS uploads require INSERT + UPDATE)
INSERT INTO storage.buckets (id, name, public)
VALUES ('incident-media', 'incident-media', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Drivers can upload own incident media"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'incident-media'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Drivers can update own incident media"
ON storage.objects FOR UPDATE
TO authenticated
USING (
  bucket_id = 'incident-media'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Drivers can read own incident media"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'incident-media'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Insurers can read all incident media"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'incident-media'
  AND public.is_insurer()
);
