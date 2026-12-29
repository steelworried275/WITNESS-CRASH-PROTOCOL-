import type { DriverProfile } from '../../shared/types.ts';

export const emptyProfile: DriverProfile = {
  fullName: '',
  phone: '',
  plate: '',
  insurer: '',
  policyNumber: '',
  contacts: [{ name: '', phone: '' }],
  emergencyNumber: '',
  cabinConsent: false,
  autoTrip: false,
  autoAlerts: true,
};

const phonePattern = /^\+?[0-9]{3,15}$/;

/** Retire espaces, points et tirets ; garde un « + » initial. */
export function normalizePhone(value: string) {
  const trimmed = value.trim();
  const digits = trimmed.replace(/[^0-9]/g, '');
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

export function isPhone(value: string) {
  return phonePattern.test(normalizePhone(value));
}

export function isContactPhone(value: string) {
  return /^(?:\+?[0-9]{7,15}|00[1-9][0-9]{7,14})$/.test(normalizePhone(value));
}

/** Contacts remplis, avec numéros normalisés ; les lignes vides sont ignorées. */
export function cleanProfile(profile: DriverProfile): DriverProfile {
  return {
    ...profile,
    fullName: profile.fullName.trim(),
    phone: normalizePhone(profile.phone),
    plate: profile.plate.trim().toUpperCase(),
    insurer: profile.insurer.trim(),
    policyNumber: profile.policyNumber.trim(),
    emergencyNumber: normalizePhone(profile.emergencyNumber),
    contacts: profile.contacts
      .map(contact => ({ name: contact.name.trim(), phone: normalizePhone(contact.phone) }))
      .filter(contact => contact.name || contact.phone),
  };
}

/** Liste des problèmes à corriger avant d'enregistrer ; vide si le profil est complet. */
export function validateProfile(profile: DriverProfile): string[] {
  const errors: string[] = [];
  if (!profile.fullName.trim()) errors.push('Indiquez votre nom.');
  if (!isPhone(profile.phone)) errors.push('Indiquez un numéro de téléphone valide.');
  if (!profile.plate.trim()) errors.push('Indiquez l’immatriculation du véhicule.');
  const contacts = profile.contacts.filter(contact => contact.name.trim() || contact.phone.trim());
  if (!contacts.length) errors.push('Ajoutez au moins un contact d’urgence.');
  contacts.forEach((contact, index) => {
    if (!contact.name.trim()) errors.push(`Contact ${index + 1} : indiquez un nom.`);
    if (!isContactPhone(contact.phone)) errors.push(`Contact ${index + 1} : numéro invalide.`);
  });
  if (!isPhone(profile.emergencyNumber)) errors.push('Indiquez le numéro à appeler après une alerte.');
  return errors;
}

/** Fusionne un profil enregistré avec les valeurs par défaut (champs ajoutés plus tard). */
export function mergeStoredProfile(stored: unknown): DriverProfile {
  if (!stored || typeof stored !== 'object') return emptyProfile;
  const value = stored as Partial<DriverProfile>;
  return {
    ...emptyProfile,
    ...value,
    contacts: Array.isArray(value.contacts) && value.contacts.length
      ? value.contacts.map(contact => ({ name: String(contact?.name ?? ''), phone: String(contact?.phone ?? '') }))
      : emptyProfile.contacts,
  };
}
