import { File, Paths } from 'expo-file-system';
import type { Severity } from '../shared/types';

/** Incident en cours, gardé sur le téléphone jusqu'à sa fin (F15). */
export type PendingIncident = {
  incidentId: string;
  severity: Severity;
  detectedAt: number;
  tripId?: string;
};

const file = new File(Paths.document, 'witness-pending-incident.json');

export async function savePendingIncident(pending: PendingIncident) {
  if (!file.exists) file.create();
  file.write(JSON.stringify(pending));
}

export async function loadPendingIncident(): Promise<PendingIncident | null> {
  if (!file.exists) return null;
  try {
    const value = JSON.parse(await file.text()) as Partial<PendingIncident>;
    if (typeof value.incidentId !== 'string' || (value.severity !== 'minor' && value.severity !== 'severe')) return null;
    return {
      incidentId: value.incidentId,
      severity: value.severity,
      detectedAt: Number(value.detectedAt) || Date.now(),
      tripId: typeof value.tripId === 'string' ? value.tripId : undefined,
    };
  } catch {
    return null;
  }
}

export async function clearPendingIncident() {
  if (file.exists) file.delete();
}
