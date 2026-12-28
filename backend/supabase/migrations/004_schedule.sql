-- WITNESS · 004 : tâche planifiée de l'interrupteur de l'homme mort
-- À exécuter UNE fois dans Supabase > SQL Editor, APRÈS 003 et après avoir déployé la
-- fonction dead-mans-switch. Remplacez les trois valeurs entre chevrons avant d'exécuter.
--
-- Toutes les 5 secondes, la base appelle la fonction dead-mans-switch, qui envoie les alertes
-- des accidents graves dont l'échéance de 30 s est passée (RG04, RG05).

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Secrets rangés dans le coffre de Supabase (Vault), jamais en clair dans la tâche.
-- <PROJECT_REF>  : Project Settings > General > Reference ID
-- <ANON_KEY>     : Project Settings > API > anon public
-- <CRON_SECRET>  : une longue chaîne aléatoire, la MÊME que le secret CRON_SECRET de la fonction
SELECT vault.create_secret('https://<PROJECT_REF>.supabase.co', 'witness_project_url');
SELECT vault.create_secret('<ANON_KEY>', 'witness_anon_key');
SELECT vault.create_secret('<CRON_SECRET>', 'witness_cron_secret');

SELECT cron.schedule(
  'witness-dead-mans-switch',
  '5 seconds',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'witness_project_url')
           || '/functions/v1/dead-mans-switch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'witness_anon_key'),
      'x-witness-cron', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'witness_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Vérifier : SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;
-- Arrêter  : SELECT cron.unschedule('witness-dead-mans-switch');
