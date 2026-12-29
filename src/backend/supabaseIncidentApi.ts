import type { Clip } from '../video/clips.ts';
import type { TusTarget } from '../video/tus.ts';
import type { Heartbeat, IncidentApi } from '../shared/incidentApi.ts';
import type { ClaimRequest, CollisionEvent, DriverProfile, IncidentTicket, Observation } from '../shared/types.ts';
import { clipPath, errorMessage, reportArgs, toTicket, uploadTarget, type SupabaseConfig } from './mapping.ts';

/** Le strict nécessaire du client Supabase, pour pouvoir le remplacer dans les tests. */
export type SupabaseLike = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
  from(table: string): {
    insert(row: Record<string, unknown>): PromiseLike<{ error: unknown }>;
  };
};

export type Session = { userId: string; accessToken: string };

/**
 * Implémentation Supabase du contrat IncidentApi (partie 4).
 * Toutes les écritures passent par les fonctions SQL de 003_incident_lifecycle.sql,
 * qui appliquent les règles du cahier des charges côté serveur.
 */
export class SupabaseIncidentApi implements IncidentApi {
  readonly live = true;
  private syncedProfile = '';
  private readonly client: SupabaseLike;
  private readonly config: SupabaseConfig;
  /** Session du conducteur, créée à la demande (connexion anonyme). */
  private readonly session: () => Promise<Session>;
  /** Trajet en cours, pour rattacher un incident. */
  private readonly currentTrip: () => string | undefined;
  /** Identifiant de secours si aucun trajet n'est en cours. */
  private readonly newId: () => string;

  constructor(
    client: SupabaseLike,
    config: SupabaseConfig,
    session: () => Promise<Session>,
    currentTrip: () => string | undefined,
    newId: () => string,
  ) {
    this.client = client;
    this.config = config;
    this.session = session;
    this.currentTrip = currentTrip;
    this.newId = newId;
  }

  private async call(name: string, args: Record<string, unknown>) {
    await this.session();
    const { data, error } = await this.client.rpc(name, args);
    if (error) throw new Error(errorMessage(error));
    return data;
  }

  private async ticket(name: string, args: Record<string, unknown>): Promise<IncidentTicket> {
    return toTicket(await this.call(name, args));
  }

  async saveProfile(profile: DriverProfile) {
    const snapshot = JSON.stringify(profile);
    if (snapshot === this.syncedProfile) return;
    await this.call('save_profile', { p_profile: profile });
    this.syncedProfile = snapshot;
  }

  async startTrip(tripId: string, startedAt: number) {
    await this.call('start_trip', { p_trip: tripId, p_started_at: new Date(startedAt).toISOString() });
  }

  async endTrip(tripId: string) {
    await this.call('end_trip', { p_trip: tripId });
  }

  async sendHeartbeat({ tripId, at, location, speedKmh, batteryPercent }: Heartbeat) {
    await this.session();
    const { error } = await this.client.from('battements').insert({
      trajet_id: tripId,
      horodatage: new Date(at).toISOString(),
      latitude: location?.latitude ?? null,
      longitude: location?.longitude ?? null,
      vitesse: speedKmh ?? null,
      batterie: batteryPercent === undefined ? null : Math.round(Math.min(100, Math.max(0, batteryPercent))),
    });
    if (error) throw new Error(errorMessage(error));
  }

  async reportIncident({ incidentId, tripId, collision, profile }: {
    incidentId: string;
    tripId?: string;
    collision: CollisionEvent;
    profile: DriverProfile;
  }) {
    // Le serveur doit connaître le conducteur et ses contacts pour pouvoir les prévenir.
    await this.saveProfile(profile);
    const trip = tripId ?? this.currentTrip() ?? this.newId();
    return this.ticket('report_incident', reportArgs(incidentId, trip, collision));
  }

  getIncident(incidentId: string) {
    return this.ticket('get_incident', { p_id: incidentId });
  }

  cancelIncident(incidentId: string) {
    return this.ticket('cancel_incident', { p_id: incidentId });
  }

  async confirmPhoneSms(incidentId: string, recipients: string[]) {
    await this.call('confirm_phone_sms', { p_id: incidentId, p_recipients: recipients });
  }

  escalateIncident(incidentId: string, observation: Observation) {
    return this.ticket('escalate_incident', { p_id: incidentId, p_observation: observation });
  }

  submitClaim(incidentId: string, claim: ClaimRequest) {
    return this.ticket('submit_claim', { p_id: incidentId, p_tow_truck: claim.towTruck });
  }

  dismissIncident(incidentId: string) {
    return this.ticket('dismiss_incident', { p_id: incidentId });
  }

  resolveUploadTarget = async (clip: Clip): Promise<TusTarget | null> => {
    try {
      return uploadTarget(this.config, await this.session(), clip);
    } catch {
      return null; // hors connexion : la file réessaiera plus tard
    }
  };

  async clipUploaded(clip: Clip) {
    const { userId } = await this.session();
    const { error } = await this.client.from('clips').insert({
      incident_id: clip.incidentId,
      camera: clip.camera === 'front' ? 'avant' : 'arriere',
      chemin_stockage: clipPath(userId, clip.incidentId, clip.camera),
      statut_envoi: 'envoye',
    });
    if (error) throw new Error(errorMessage(error));
  }
}
