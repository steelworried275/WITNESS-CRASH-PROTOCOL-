import { AppState } from 'react-native';
import { createClient } from '@supabase/supabase-js';
import { Directory, File, Paths } from 'expo-file-system';
import { newIncidentId } from '../video';
import type { IncidentApi } from '../shared/incidentApi';
import { readConfig } from './mapping';
import { SupabaseIncidentApi, type Session } from './supabaseIncidentApi';

/** Session de connexion gardée dans un fichier privé de l'application. */
const authDirectory = new Directory(Paths.document, 'witness-auth');

function keyFile(key: string) {
  return new File(authDirectory, `${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
}

const fileStorage = {
  async getItem(key: string) {
    const file = keyFile(key);
    return file.exists ? file.text() : null;
  },
  async setItem(key: string, value: string) {
    if (!authDirectory.exists) authDirectory.create({ intermediates: true });
    const file = keyFile(key);
    if (!file.exists) file.create();
    file.write(value);
  },
  async removeItem(key: string) {
    const file = keyFile(key);
    if (file.exists) file.delete();
  },
};

/**
 * Serveur Supabase réel si EXPO_PUBLIC_SUPABASE_URL et EXPO_PUBLIC_SUPABASE_ANON_KEY sont
 * définies au moment du build ; sinon `null`, et l'application garde le serveur fictif.
 */
export function createLiveApi(currentTrip: () => string | undefined): IncidentApi | null {
  const config = readConfig({
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  });
  if (!config) return null;

  const client = createClient(config.url, config.anonKey, {
    auth: { storage: fileStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
  });

  // Recommandé par Supabase sur mobile : rafraîchir la session seulement au premier plan.
  AppState.addEventListener('change', state => {
    if (state === 'active') client.auth.startAutoRefresh();
    else client.auth.stopAutoRefresh();
  });

  let signingIn: Promise<Session> | null = null;
  async function session(): Promise<Session> {
    const { data } = await client.auth.getSession();
    if (data.session) return { userId: data.session.user.id, accessToken: data.session.access_token };
    // Pas de compte à créer : chaque téléphone reçoit un compte anonyme propre.
    signingIn ??= client.auth.signInAnonymously()
      .then(({ data: signedIn, error }) => {
        if (error || !signedIn.session) throw new Error(error?.message ?? 'Connexion au serveur impossible.');
        return { userId: signedIn.session.user.id, accessToken: signedIn.session.access_token };
      })
      .finally(() => { signingIn = null; });
    return signingIn;
  }

  return new SupabaseIncidentApi(client, config, session, currentTrip, newIncidentId);
}
