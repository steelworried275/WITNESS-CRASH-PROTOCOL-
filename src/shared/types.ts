/**
 * Types partagés par toute l'équipe Witness.
 * Toute modification doit être validée par les membres concernés (voir README).
 */

/** Même définition que `Severity` dans `src/video`. */
export type Severity = 'minor' | 'severe';

export type GeoPoint = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
};

/** Émis par la partie Capteurs et détection (membre 2) quand une collision est détectée. */
export type CollisionEvent = {
  severity: Severity;
  /** Horodatage local, en millisecondes depuis l'époque Unix. */
  detectedAt: number;
  peakG?: number;
  soundLevelDb?: number;
  speedBeforeKmh?: number;
  location?: GeoPoint;
  /** Vrai quand l'événement vient du mode démonstration. */
  simulated?: boolean;
};

/** Vitesse courante, émise par la partie Capteurs (membre 2). */
export type SpeedSample = {
  speedKmh: number;
  at: number;
  location?: GeoPoint;
};

/** Niveau sonore mesuré par le micro, en dBFS (0 = saturation, −160 = silence). */
export type SoundLevelSample = {
  levelDb: number;
  at: number;
};

export type EmergencyContact = {
  name: string;
  phone: string;
};

/** Profil conducteur, saisi dans l'interface mobile (membre 3). */
export type DriverProfile = {
  fullName: string;
  phone: string;
  plate: string;
  insurer: string;
  policyNumber: string;
  contacts: EmergencyContact[];
  /** Numéro composé après une alerte. Jamais un vrai numéro d'urgence pendant les tests. */
  emergencyNumber: string;
  /** Accord des occupants pour filmer l'habitacle après un accident grave. */
  cabinConsent: boolean;
  /** Démarrage et arrêt automatiques des trajets selon la vitesse. */
  autoTrip: boolean;
  /**
   * Après un accident grave : SMS depuis la SIM et appel du numéro configuré si nécessaire.
   */
  autoAlerts: boolean;
};

export type Priority = 'normal' | 'high';

export type IncidentStatus =
  | 'countdown'        // accident grave : compte à rebours en cours côté serveur
  | 'cancelled'        // le conducteur a appuyé sur « Je vais bien »
  | 'alert_sent'       // l'alerte est partie (par le serveur)
  | 'alert_failed'     // aucun SMS pris en charge par le relais serveur
  | 'awaiting_driver'  // accident mineur : en attente de la décision du conducteur
  | 'claim_sent'       // déclaration de sinistre envoyée
  | 'dismissed';       // accident mineur ignoré par le conducteur

/** Réponse du serveur (membre 4). Le serveur fait foi pour le compte à rebours. */
export type IncidentTicket = {
  id: string;
  severity: Severity;
  status: IncidentStatus;
  priority: Priority;
  /** Échéance de l'alerte, horloge du serveur (accident grave uniquement). */
  deadlineAt?: number;
  /** Heure du serveur au moment de la réponse, pour corriger le décalage d'horloge. */
  serverNow: number;
  alertSentAt?: number;
  /** Le prestataire a accepté l'envoi, ou le téléphone a confirmé la transmission au réseau. */
  smsStatus?: 'pending' | 'sending' | 'accepted' | 'partial' | 'failed';
  smsRecipients?: string[];
};

/** Observations facultatives de l'IA sur l'habitacle. */
export type Observation = {
  occupants: number;
  eyesOpen?: boolean;
  moving?: boolean;
  /** Vrai si au moins un occupant ne réagit pas (yeux fermés et immobile). */
  unresponsive: boolean;
  observedAt: number;
};

export type ClaimRequest = {
  towTruck: boolean;
  note?: string;
};
