import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/**
 * Mode démo : données fictives, sans base. Actif si VITE_DEMO_MODE=true
 * ou si l'URL / la clé Supabase ne sont pas renseignées.
 */
export const isDemo =
  import.meta.env.VITE_DEMO_MODE === "true" || !url || !anonKey;

/**
 * Client Supabase côté navigateur, avec la clé "anon" uniquement.
 * La sécurité repose sur les règles RLS de la base : seul un compte
 * dont conducteurs.role = 'insurer' peut lire les données de tous.
 */
export const supabase: SupabaseClient | null = isDemo
  ? null
  : createClient(url!, anonKey!);

export const MEDIA_BUCKET = "incident-media";
