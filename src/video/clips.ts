import { Directory, File, Paths } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import { VideoNative } from './native';
import { uploadTus, type TusTarget } from './tus';

export type Clip = {
  id: string;
  incidentId: string;
  camera: 'rear' | 'front';
  uri: string;
  savedAt: number;
  upload?: UploadState;
};

type UploadState = {
  status: 'queued' | 'retry' | 'sent';
  attempts: number;
  retryAt: number;
  destinationId?: string;
  resumeUrl?: string;
  message?: string;
};

export type ResolveUploadTarget = (clip: Clip) => Promise<TusTarget | null>;

const directory = new Directory(Paths.document, 'witness-clips');
const cameras = ['rear', 'front'] as const;
const approvals = new Map<string, Promise<void>>();
let sending: Promise<void> | undefined;

export async function listClips(): Promise<Clip[]> {
  if (!directory.exists) return [];
  const states = await VideoNative.getUploadStates();
  return directory.list().flatMap(incident => {
    if (!(incident instanceof Directory)) return [];
    return cameras.flatMap(camera => {
      const file = new File(incident, `${camera}.mp4`);
      if (!file.exists || !file.size) return [];
      const id = `${incident.name}/${camera}`;
      return [{
        id,
        incidentId: incident.name,
        camera,
        uri: file.uri,
        savedAt: file.modificationTime ?? 0,
        upload: states[id] ? JSON.parse(states[id]) as UploadState : undefined,
      }];
    });
  }).sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id));
}

function store(clip: Clip, state: UploadState) {
  return VideoNative.saveUploadState(clip.id, JSON.stringify(state));
}

/** Call only after the incident flow authorizes the transfer of this clip. */
export function queueClip(clip: Clip): Promise<void> {
  const pending = approvals.get(clip.id);
  if (pending) return pending;
  const approval = (async () => {
    const current = (await listClips()).find(item => item.id === clip.id);
    if (!current) throw new Error('Clip local introuvable.');
    if (!current.upload) await store(current, { status: 'queued', attempts: 0, retryAt: 0 });
  })().finally(() => approvals.delete(clip.id));
  approvals.set(clip.id, approval);
  return approval;
}

/**
 * Envoie les clips autorisés. `onSent` est appelé une fois par clip entièrement envoyé
 * (le backend l'enregistre alors pour le tableau de bord).
 */
export function runUploadQueue(
  resolve: ResolveUploadTarget,
  force = false,
  onSent?: (clip: Clip) => Promise<void> | void,
): Promise<void> {
  if (sending) return sending;
  sending = (async () => {
    for (const clip of await listClips()) {
      let state = clip.upload;
      if (!state || state.status === 'sent' || (!force && state.retryAt > Date.now())) continue;
      try {
        const target = await resolve(clip);
        if (!target) continue;
        if (state.destinationId && state.destinationId !== target.destinationId) {
          throw new Error('Le compte ou la destination d’envoi a changé.');
        }
        const handle = new File(clip.uri).open();
        try {
          const size = handle.size;
          if (!size) throw new Error('Clip local illisible.');
          await uploadTus(fetch, target, {
            size,
            read(offset, length) {
              handle.offset = offset;
              return handle.readBytes(length);
            },
          }, state.resumeUrl, async resumeUrl => {
            state = { ...state!, resumeUrl, destinationId: target.destinationId };
            await store(clip, state);
          });
        } finally {
          handle.close();
        }
        await store(clip, { status: 'sent', attempts: state.attempts, retryAt: 0 });
        try {
          await onSent?.(clip);
        } catch {
          // Le fichier est bien envoyé ; seul l'enregistrement pour le tableau de bord a échoué.
        }
      } catch (failure) {
        const attempts = state.attempts + 1;
        const delay = Math.min(5_000 * 2 ** Math.min(attempts - 1, 6), 300_000);
        await store(clip, {
          ...state,
          status: 'retry',
          attempts,
          retryAt: Date.now() + delay,
          message: failure instanceof Error ? failure.message : 'L’envoi sera réessayé.',
        });
      }
    }
  })().finally(() => { sending = undefined; });
  return sending;
}
