import { File, Paths } from 'expo-file-system';
import type { DriverProfile } from '../shared/types';
import { mergeStoredProfile } from './logic/profile';

const file = new File(Paths.document, 'witness-profile.json');

/** Profil enregistré sur le téléphone, ou le profil vide au premier lancement. */
export async function loadProfile(): Promise<{ profile: DriverProfile; saved: boolean }> {
  if (!file.exists) return { profile: mergeStoredProfile(null), saved: false };
  try {
    return { profile: mergeStoredProfile(JSON.parse(await file.text())), saved: true };
  } catch {
    return { profile: mergeStoredProfile(null), saved: false };
  }
}

export function saveProfile(profile: DriverProfile) {
  if (!file.exists) file.create();
  file.write(JSON.stringify(profile));
}
