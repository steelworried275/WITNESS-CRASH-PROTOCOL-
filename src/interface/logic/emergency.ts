import type { CollisionEvent, DriverProfile, GeoPoint } from '../../shared/types.ts';
import { isContactPhone, isPhone, normalizePhone } from './profile.ts';

/** Délai laissé au conducteur pour annuler l'appel après un accident. Le SOS est immédiat. */
export const AUTO_CALL_DELAY_MS = 30_000;
/** Deux passages de la tâche serveur (5 s) suffisent avant de faire partir le secours par SIM. */
export const SERVER_SMS_GRACE_MS = 10_000;

export function waitForServerSms(status: string | undefined, offline: boolean, deadlineAt: number, now: number) {
  return !offline && (status === 'pending' || status === 'sending') && now < deadlineAt + SERVER_SMS_GRACE_MS;
}

/** Les contacts marocains peuvent être enregistrés au format local, +212 ou 00212. */
export function canonicalContactNumber(value: string) {
  const number = normalizePhone(value);
  if (/^00[1-9]\d{7,14}$/.test(number)) return `+${number.slice(2)}`;
  if (/^0[5-7]\d{8}$/.test(number)) return `+212${number.slice(1)}`;
  return number;
}

/** Numéros des contacts d'urgence, normalisés et sans doublon. */
export function alertRecipients(profile: DriverProfile): string[] {
  const numbers = profile.contacts
    .map(contact => canonicalContactNumber(contact.phone))
    .filter(isContactPhone);
  return [...new Set(numbers)];
}

export function unsentRecipients(recipients: string[], ...accepted: string[][]) {
  const sent = new Set(accepted.flat().map(canonicalContactNumber));
  return recipients.filter(number => !sent.has(canonicalContactNumber(number)));
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

/**
 * Texte du SMS envoyé par le téléphone : court (un seul SMS si possible), avec un lien de carte.
 * Sans accents rares pour rester dans l'alphabet SMS standard.
 */
export function alertSmsText(profile: DriverProfile, collision: CollisionEvent | undefined, now = Date.now()) {
  return emergencyMessage(profile, 'accident grave', collision?.location, collision?.detectedAt ?? now);
}

export function sosSmsText(profile: DriverProfile, location?: GeoPoint, now = Date.now()) {
  return emergencyMessage(profile, 'demande d’aide urgente', location, now);
}

function emergencyMessage(profile: DriverProfile, reason: string, location: GeoPoint | undefined, atMs: number) {
  const name = profile.fullName.trim() || 'le conducteur';
  const time = new Date(atMs);
  const at = `${pad(time.getHours())}h${pad(time.getMinutes())}`;
  const place = location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
    ? `Position : https://maps.google.com/?q=${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`
    : 'Position inconnue.';
  const plate = profile.plate.trim() ? ` (${profile.plate.trim()})` : '';
  return `WITNESS : ${reason} de ${name}${plate} a ${at}. ${place} Appelez cette personne ou les secours.`;
}

export function emergencyCallNumber(profile: DriverProfile) {
  return isPhone(profile.emergencyNumber) ? normalizePhone(profile.emergencyNumber) : undefined;
}

export type SmsAttempt = 'sent' | 'unknown';
export type PhoneSms = 'off' | 'sending' | 'sent' | 'partial' | 'failed' | 'unknown' | 'unavailable';
export type CallAttempt = 'requested' | 'dialer' | 'failed';
export type PhoneSmsResult = { status: PhoneSms; sent: string[]; failed: string[] };

export const smsStatusText: Record<PhoneSms, string> = {
  off: 'En attente.',
  sending: 'Envoi des SMS en cours…',
  sent: 'SMS transmis au réseau mobile. La réception reste à confirmer.',
  partial: 'SMS transmis à une partie des contacts. Vérifiez les autres destinataires.',
  failed: 'Échec de l’envoi des SMS. Vérifiez la SIM et le réseau mobile.',
  unknown: 'Le réseau mobile n’a pas confirmé l’envoi des SMS.',
  unavailable: 'SMS indisponible. Vérifiez les contacts, la SIM et l’autorisation SMS.',
};

export function callStatusText(status: CallAttempt, number: string) {
  switch (status) {
    case 'requested': return `Appel demandé au ${number}.`;
    case 'dialer': return `Numéro ${number} ouvert. Appuyez sur Appeler dans le téléphone.`;
    case 'failed': return `Appel au ${number} impossible. Vérifiez le réseau et l’autorisation d’appel.`;
  }
}

export async function sendToContacts(
  recipients: string[], text: string, send: (phone: string, text: string) => Promise<SmsAttempt>,
): Promise<PhoneSmsResult> {
  if (!recipients.length) return { sent: [], failed: [], status: 'unavailable' };
  const results = await Promise.allSettled(recipients.map(async phone => send(phone, text)));
  const sent = recipients.filter((_, index) => {
    const result = results[index];
    return result.status === 'fulfilled' && result.value === 'sent';
  });
  const failed = recipients.filter((_, index) => results[index].status === 'rejected');
  const status: PhoneSms = sent.length === recipients.length ? 'sent' : sent.length ? 'partial'
    : failed.length === recipients.length ? 'failed' : 'unknown';
  return { sent, failed, status };
}

export function beginSos(profile: DriverProfile, location: GeoPoint | undefined, phone: {
  send: (recipients: string[], text: string) => Promise<PhoneSmsResult>;
  call: (number: string) => Promise<CallAttempt>;
}) {
  const text = sosSmsText(profile, location);
  const number = emergencyCallNumber(profile);
  const sms = phone.send(alertRecipients(profile), text);
  const voice = number ? phone.call(number) : Promise.resolve('failed' as const);
  return { sms, voice, text, number };
}
