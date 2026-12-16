-- WITNESS · Tableau de bord : gestion des accès
-- À exécuter UNE fois dans Supabase > SQL Editor, APRÈS 001_initial_schema.sql.
-- Ne crée aucune table : ajoute seulement une protection et une fonction.

-- 1) Sécurité : avec 001, la règle "Users manage own profile" permet à un
--    conducteur de modifier sa propre ligne... y compris la colonne role.
--    Il pourrait donc se passer lui-même en 'insurer' et lire les données
--    de tout le monde. Ce trigger l'en empêche : seul un assureur (ou le
--    SQL Editor / la clé service_role) peut changer un rôle.
CREATE OR REPLACE FUNCTION public.protect_conducteur_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL                -- appel depuis une app (pas le SQL Editor)
     AND NOT public.is_insurer()
     AND (TG_OP = 'INSERT' AND NEW.role <> 'driver'
          OR TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role) THEN
    RAISE EXCEPTION 'Seul un assureur peut modifier un rôle';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_conducteur_role ON public.conducteurs;
CREATE TRIGGER trg_protect_conducteur_role
  BEFORE INSERT OR UPDATE ON public.conducteurs
  FOR EACH ROW EXECUTE FUNCTION public.protect_conducteur_role();

-- 2) Fonction appelée par la page "Accès & permissions" du tableau de bord.
--    Elle vérifie elle-même que l'appelant est assureur.
CREATE OR REPLACE FUNCTION public.set_conducteur_role(target UUID, new_role TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_insurer() THEN
    RAISE EXCEPTION 'Accès refusé : réservé aux assureurs';
  END IF;
  IF new_role NOT IN ('driver', 'insurer') THEN
    RAISE EXCEPTION 'Rôle invalide : %', new_role;
  END IF;
  IF target = auth.uid() THEN
    RAISE EXCEPTION 'Vous ne pouvez pas modifier votre propre rôle';
  END IF;
  UPDATE public.conducteurs SET role = new_role WHERE id = target;
END;
$$;

REVOKE ALL ON FUNCTION public.set_conducteur_role(UUID, TEXT) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_conducteur_role(UUID, TEXT) TO authenticated;

-- 3) Créer le PREMIER compte assureur (à faire à la main, une seule fois) :
--    a. Supabase > Authentication > Users > "Add user" (email + mot de passe).
--    b. Copier son "User UID", puis exécuter ici, en remplaçant l'UID :
--
-- INSERT INTO public.conducteurs (id, nom, telephone, numero_urgence, role)
-- VALUES ('COLLER-L-UID-ICI', 'Assureur Démo', '+212600000000', '15', 'insurer')
-- ON CONFLICT (id) DO UPDATE SET role = 'insurer';
