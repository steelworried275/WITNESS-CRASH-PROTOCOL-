import type { CollisionEvent, DriverProfile } from '../../shared/types.ts';
import { normalizePhone } from './profile.ts';

/** Pauses avant chaque essai d'envoi d'un SMS (le premier part tout de suite). */
export const SMS_RETRY_DELAYS_MS = [0, 10_000, 20_000, 40_000];

/** Suivi d'un SMS : envoyé = accepté par le réseau ; remis = arrivé sur le téléphone du contact. */
export type SmsStatus = 'sending' | 'retrying' | 'sent' | 'delivered' | 'undelivered' | 'failed';

const smsRank: Record<SmsStatus, number> = {
  sending: 0, retrying: 1, failed: 2, sent: 3, undelivered: 4, delivered: 5,
};

/** Un statut ne recule jamais (un accusé de réception arrivé en premier n'est pas écrasé). */
export function mergeSmsStatus(previous: SmsStatus | undefined, next: SmsStatus): SmsStatus {
  if (!previous) return next;
  if (next === 'failed' && (previous === 'sending' || previous === 'retrying')) return next;
  return smsRank[next] >= smsRank[previous] ? next : previous;
}

/** Résumé pour l'écran : au moins un contact prévenu, tous, ou aucun. */
export function smsSummary(statuses: Record<string, SmsStatus>) {
  const values = Object.values(statuses);
  const reached = values.filter(status => status === 'sent' || status === 'delivered').length;
  const pending = values.filter(status => status === 'sending' || status === 'retrying').length;
  return { total: values.length, reached, pending, failed: values.length - reached - pending };
}

/** Texte lu pendant l'appel automatique. */
export function callMessage(profile: DriverProfile) {
  const name = profile.fullName.trim() || 'Le conducteur';
  return `Message automatique de Witness. ${name} a eu un accident grave et ne répond pas. `
    + 'Sa position vient de vous être envoyée par SMS. Appelez les secours.';
}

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

/** Premier contact à appeler automatiquement, s'il y en a un. */
export function autoCallTarget(profile: DriverProfile) {
  const contact = profile.contacts.find(item => normalizePhone(item.phone).length >= 3);
  return contact ? { name: contact.name.trim() || contact.phone, phone: normalizePhone(contact.phone) } : undefined;
}
