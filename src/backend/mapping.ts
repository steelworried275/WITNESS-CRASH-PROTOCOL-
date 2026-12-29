import type { TusTarget } from '../video/tus.ts';
import type { CollisionEvent, IncidentTicket } from '../shared/types.ts';

/** Bucket privé créé par 001_initial_schema.sql. */
export const MEDIA_BUCKET = 'incident-media';

export type SupabaseConfig = { url: string; anonKey: string };

/** Lit la configuration publique (clé « anon », jamais la clé service_role). */
export function readConfig(env: Record<string, string | undefined>): SupabaseConfig | null {
  const url = env.EXPO_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, '');
  const anonKey = env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey || !/^https:\/\//.test(url)) return null;
  return { url, anonKey };
}

/** Arguments de la fonction SQL report_incident. */
export function reportArgs(incidentId: string, tripId: string, collision: CollisionEvent) {
  return {
    p_id: incidentId,
    p_trip: tripId,
    p_severity: collision.severity,
    p_detected_at: new Date(collision.detectedAt).toISOString(),
    p_peak_g: collision.peakG ?? null,
    p_speed_before_kmh: collision.speedBeforeKmh ?? null,
    p_latitude: collision.location?.latitude ?? null,
    p_longitude: collision.location?.longitude ?? null,
    p_sound_db: collision.soundLevelDb ?? null,
  };
}

const statuses = new Set(['countdown', 'cancelled', 'alert_sent', 'alert_failed', 'awaiting_driver', 'claim_sent', 'dismissed']);
const smsStatuses = new Set(['pending', 'sending', 'accepted', 'partial', 'failed']);

/** Valide la réponse JSON du serveur et la convertit en ticket du contrat. */
export function toTicket(raw: unknown): IncidentTicket {
  const value = raw as Record<string, unknown> | null;
  if (!value || typeof value.id !== 'string' || !statuses.has(String(value.status)) || typeof value.serverNow !== 'number') {
    throw new Error('Réponse du serveur inattendue.');
  }
  return {
    id: value.id,
    severity: value.severity === 'severe' ? 'severe' : 'minor',
    status: value.status as IncidentTicket['status'],
    priority: value.priority === 'high' ? 'high' : 'normal',
    deadlineAt: typeof value.deadlineAt === 'number' ? value.deadlineAt : undefined,
    serverNow: value.serverNow,
    alertSentAt: typeof value.alertSentAt === 'number' ? value.alertSentAt : undefined,
    ...(smsStatuses.has(String(value.smsStatus)) && { smsStatus: value.smsStatus as IncidentTicket['smsStatus'] }),
    ...(Array.isArray(value.smsRecipients) && {
      smsRecipients: value.smsRecipients.filter((number): number is string => typeof number === 'string'),
    }),
  };
}

/** Chemin d'un clip dans le bucket : <utilisateur>/<incident>/<arriere|avant>.mp4 (règles de 001). */
export function clipPath(userId: string, incidentId: string, camera: 'rear' | 'front') {
  return `${userId}/${incidentId}/${camera === 'front' ? 'avant' : 'arriere'}.mp4`;
}

/** Destination TUS (reprise d'envoi) de Supabase Storage pour la file de la partie 1. */
export function uploadTarget(
  config: SupabaseConfig,
  session: { userId: string; accessToken: string },
  clip: { incidentId: string; camera: 'rear' | 'front' },
): TusTarget {
  return {
    url: `${config.url}/storage/v1/upload/resumable`,
    destinationId: `supabase:${config.url}:${session.userId}`,
    headers: {
      authorization: `Bearer ${session.accessToken}`,
      apikey: config.anonKey,
      'x-upsert': 'true',
    },
    metadata: {
      bucketName: MEDIA_BUCKET,
      objectName: clipPath(session.userId, clip.incidentId, clip.camera),
      contentType: 'video/mp4',
      cacheControl: '3600',
    },
  };
}

/** Message lisible à partir d'une erreur Supabase. */
export function errorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return String(error);
}
