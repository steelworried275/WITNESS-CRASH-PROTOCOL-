-- WITNESS · 004 : tâche planifiée de l'interrupteur de l'homme mort
-- À exécuter UNE fois dans Supabase > SQL Editor, APRÈS 003 et après avoir déployé la
-- fonction dead-mans-switch. Remplacez seulement <PROJECT_REF> avant d'exécuter (ce n'est pas un secret).
--
-- Toutes les 5 secondes, la base appelle la fonction dead-mans-switch, qui envoie les alertes
-- des accidents graves dont l'échéance de 30 s est passée (RG04, RG05).

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- <PROJECT_REF> : Project Settings > General > Project ID (visible aussi dans l'adresse du tableau de bord).
-- Le code secret de la tâche est créé ICI, par la base, et rangé dans le coffre (Vault) :
-- personne n'a à le copier, et les fonctions le vérifient avec witness_cron_ok().
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'witness_cron_secret') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'witness_cron_secret');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'witness_project_url') THEN
    PERFORM vault.create_secret('https://<PROJECT_REF>.supabase.co', 'witness_project_url');
  END IF;
END
$do$;

-- Réservée au serveur (service_role) : les fonctions Edge s'en servent pour reconnaître la tâche.
CREATE OR REPLACE FUNCTION public.witness_cron_ok(p_secret TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT p_secret IS NOT NULL AND p_secret = (
    SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'witness_cron_secret'
  );
$fn$;
REVOKE ALL ON FUNCTION public.witness_cron_ok(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.witness_cron_ok(TEXT) TO service_role;

SELECT cron.schedule(
  'witness-dead-mans-switch',
  '5 seconds',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'witness_project_url')
           || '/functions/v1/dead-mans-switch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-witness-cron', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'witness_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Vérifier : SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;
-- Arrêter  : SELECT cron.unschedule('witness-dead-mans-switch');
