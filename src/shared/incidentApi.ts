import type { Clip, ResolveUploadTarget } from '../video/clips.ts';
import type {
  ClaimRequest, CollisionEvent, DriverProfile, GeoPoint, IncidentTicket, Observation,
} from './types.ts';

/**
 * Contrat entre l'interface mobile (membre 3) et le backend (membre 4).
 * Le backend fournit une implémentation Supabase ; `MockIncidentApi` sert en attendant.
 *
 * Règles à respecter côté serveur :
 * - accident grave : le compte à rebours démarre à la réception (30 s) et le serveur
 *   envoie lui-même l'alerte à l'échéance (interrupteur de l'homme mort) ;
 * - `escalateIncident` ne peut que raccourcir l'échéance, jamais l'allonger (RG01) ;
 * - `cancelIncident` est refusé une fois l'alerte envoyée.
 */
export interface IncidentApi {
  /**
   * Signale la détection immédiatement, avant toute interaction.
   * Doit être idempotent : l'application renvoie le même `incidentId` tant que le serveur
   * n'a pas répondu, et le serveur renvoie alors l'incident existant sans relancer le compte à rebours.
   */
  reportIncident(input: {
    incidentId: string;
    tripId?: string;
    collision: CollisionEvent;
    profile: DriverProfile;
  }): Promise<IncidentTicket>;

  /** État actuel de l'incident (interrogé chaque seconde pendant le compte à rebours). */
  getIncident(incidentId: string): Promise<IncidentTicket>;

  /** « Je vais bien » : annule l'alerte si elle n'est pas encore partie. */
  cancelIncident(incidentId: string): Promise<IncidentTicket>;

  /** Destinataires auxquels la SIM a déjà transmis le SMS. */
  confirmPhoneSms?(incidentId: string, recipients: string[]): Promise<void>;

  /** Observation de l'IA : peut seulement rendre l'alerte plus urgente. */
  escalateIncident(incidentId: string, observation: Observation): Promise<IncidentTicket>;

  /** Accident mineur confirmé par le conducteur. */
  submitClaim(incidentId: string, claim: ClaimRequest): Promise<IncidentTicket>;

  /** Accident mineur ignoré par le conducteur. */
  dismissIncident(incidentId: string): Promise<IncidentTicket>;

  /** Destination des clips pour la file d'envoi de la partie 1 ; `null` désactive l'envoi. */
  resolveUploadTarget: ResolveUploadTarget;

  /** Clip entièrement envoyé : le serveur l'enregistre pour le tableau de bord (F11, F13). */
  clipUploaded?(clip: Clip): Promise<void>;

  /** Profil saisi sur le téléphone (F01). */
  saveProfile?(profile: DriverProfile): Promise<void>;

  /** Début et fin de trajet (F02). L'identifiant est créé par le téléphone. */
  startTrip?(tripId: string, startedAt: number): Promise<void>;
  endTrip?(tripId: string): Promise<void>;

  /** Battement toutes les 30 s pendant un trajet (F10). */
  sendHeartbeat?(heartbeat: Heartbeat): Promise<void>;

  /** Vrai quand l'application parle au serveur réel (faux : serveur fictif de démonstration). */
  readonly live?: boolean;
}

export type Heartbeat = {
  tripId: string;
  at: number;
  location?: GeoPoint;
  speedKmh?: number;
  /** Niveau de batterie, de 0 à 100. */
  batteryPercent?: number;
};
