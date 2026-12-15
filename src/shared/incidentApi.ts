import type { ResolveUploadTarget } from '../video/clips.ts';
import type {
  ClaimRequest, CollisionEvent, DriverProfile, IncidentTicket, Observation,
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
    collision: CollisionEvent;
    profile: DriverProfile;
  }): Promise<IncidentTicket>;

  /** État actuel de l'incident (interrogé chaque seconde pendant le compte à rebours). */
  getIncident(incidentId: string): Promise<IncidentTicket>;

  /** « Je vais bien » : annule l'alerte si elle n'est pas encore partie. */
  cancelIncident(incidentId: string): Promise<IncidentTicket>;

  /** Observation de l'IA : peut seulement rendre l'alerte plus urgente. */
  escalateIncident(incidentId: string, observation: Observation): Promise<IncidentTicket>;

  /** Accident mineur confirmé par le conducteur. */
  submitClaim(incidentId: string, claim: ClaimRequest): Promise<IncidentTicket>;

  /** Accident mineur ignoré par le conducteur. */
  dismissIncident(incidentId: string): Promise<IncidentTicket>;

  /** Destination des clips pour la file d'envoi du membre 1 ; `null` désactive l'envoi. */
  resolveUploadTarget: ResolveUploadTarget;
}
