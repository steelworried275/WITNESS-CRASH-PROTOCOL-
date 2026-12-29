import { File, Paths } from 'expo-file-system';

export type EmergencyAction = { incidentId: string; at: number } & (
  { kind: 'cancel' } | { kind: 'sms'; recipients: string[] }
);

const file = new File(Paths.document, 'witness-emergency-actions.json');
const MAX_AGE_MS = 24 * 60 * 60_000;

export function pendingEmergencyActions(): EmergencyAction[] {
  try {
    if (!file.exists) return [];
    const value: unknown = JSON.parse(file.textSync());
    if (Array.isArray(value)) return value.filter(item => item && typeof item.incidentId === 'string'
      && (item.kind === 'cancel' || (item.kind === 'sms' && Array.isArray(item.recipients)))
      && Date.now() - item.at < MAX_AGE_MS);
  } catch {
    // Un fichier illisible ne doit pas empêcher un nouveau SOS.
  }
  return [];
}

function write(actions: EmergencyAction[]) {
  if (!file.exists) file.create();
  file.write(JSON.stringify(actions));
}

export function queueEmergencyAction(action: EmergencyAction) {
  const existing = pendingEmergencyActions();
  write([...existing, action]);
}

export function completeEmergencyAction(action: EmergencyAction) {
  write(pendingEmergencyActions().filter(item => item.kind !== action.kind
    || item.incidentId !== action.incidentId || item.at !== action.at));
}
