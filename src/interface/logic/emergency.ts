import type { CollisionEvent, DriverProfile } from '../../shared/types.ts';
import { normalizePhone } from './profile.ts';

/** Sans réaction après l'alerte pendant ce délai, le téléphone appelle le premier contact. */
export const AUTO_CALL_DELAY_MS = 30_000;
/** Variation d'accélération (en g) qui montre que quelqu'un a bougé le téléphone. */
export const MOVEMENT_G = 0.35;

export type Acceleration = { x: number; y: number; z: number };

/** Numéros des contacts d'urgence, normalisés et sans doublon. */
export function alertRecipients(profile: DriverProfile): string[] {
  const numbers = profile.contacts
    .map(contact => normalizePhone(contact.phone))
    .filter(number => number.length >= 3);
  return [...new Set(numbers)];
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

/**
 * Texte du SMS envoyé par le téléphone : court (un seul SMS si possible), avec un lien de carte.
 * Sans accents rares pour rester dans l'alphabet SMS standard.
 */
export function alertSmsText(profile: DriverProfile, collision: CollisionEvent | undefined, now = Date.now()) {
  const name = profile.fullName.trim() || 'le conducteur';
  const time = new Date(collision?.detectedAt ?? now);
  const at = `${pad(time.getHours())}h${pad(time.getMinutes())}`;
  const place = collision?.location
    ? `Position : https://maps.google.com/?q=${collision.location.latitude.toFixed(5)},${collision.location.longitude.toFixed(5)}`
    : 'Position inconnue.';
  const plate = profile.plate.trim() ? ` (${profile.plate.trim()})` : '';
  return `WITNESS : accident grave de ${name}${plate} a ${at}, sans reponse depuis 30 s. ${place} Appelez-le ou appelez les secours.`;
}

/** Vrai si l'accélération a assez changé pour montrer que le téléphone a été bougé. */
export function phoneMoved(reference: Acceleration, sample: Acceleration, threshold = MOVEMENT_G) {
  const dx = sample.x - reference.x;
  const dy = sample.y - reference.y;
  const dz = sample.z - reference.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) >= threshold;
}

/** Premier contact à appeler automatiquement, s'il y en a un. */
export function autoCallTarget(profile: DriverProfile) {
  const contact = profile.contacts.find(item => normalizePhone(item.phone).length >= 3);
  return contact ? { name: contact.name.trim() || contact.phone, phone: normalizePhone(contact.phone) } : undefined;
}
