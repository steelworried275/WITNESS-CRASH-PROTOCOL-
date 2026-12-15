import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Linking } from 'react-native';
import { listClips, newIncidentId, queueClip, runUploadQueue, type Dashcam } from '../video';
import { detection } from '../shared/detection';
import type { IncidentApi } from '../shared/incidentApi';
import type { ObservationProvider } from '../shared/observations';
import type { CollisionEvent, DriverProfile, IncidentTicket, Observation, Priority } from '../shared/types';
import { clockOffset, LOCAL_COUNTDOWN_MS, remainingMs, shortenOnly } from './logic/countdown';

export type FlowPhase = 'idle' | 'severe' | 'minor' | 'alert';
export type CabinState = 'waiting' | 'recording' | 'saved' | 'failed' | 'no-consent';

export type FlowState = {
  phase: FlowPhase;
  incidentId?: string;
  collision?: CollisionEvent;
  /** Échéance de l'alerte, sur l'horloge du serveur (ou du téléphone hors connexion). */
  deadlineAt?: number;
  offset: number;
  /** Vrai tant que le serveur n'a pas confirmé la réception de l'incident. */
  offline: boolean;
  priority: Priority;
  observation?: Observation | null;
  cabin: CabinState;
  /** L'alerte est partie par le serveur (faux = hors connexion, appel manuel nécessaire). */
  alertSentByServer?: boolean;
  busy: boolean;
  error?: string;
};

const idle: FlowState = { phase: 'idle', offset: 0, offline: false, priority: 'normal', cabin: 'waiting', busy: false };
const OFFLINE_ESCALATED_MS = 10_000;

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Déroulement d'un incident, de la détection à l'alerte ou à la déclaration.
 * Le serveur fait foi pour le compte à rebours ; le téléphone prend le relais hors connexion.
 */
export function useIncidentFlow({ api, observations, profile, dashcam, tripActive }: {
  api: IncidentApi;
  observations: ObservationProvider;
  profile: DriverProfile;
  dashcam: RefObject<Dashcam | null>;
  tripActive: boolean;
}) {
  const [state, setState] = useState<FlowState>(idle);
  const [now, setNow] = useState(Date.now());
  const [notice, setNotice] = useState('');
  const current = useRef(state);
  current.current = state;
  const latest = useRef({ profile, tripActive, api, observations });
  latest.current = { profile, tripActive, api, observations };

  const update = useCallback((change: Partial<FlowState>) => {
    setState(previous => ({ ...previous, ...change }));
  }, []);

  /** Applique une réponse du serveur à l'incident en cours. */
  const apply = useCallback((ticket: IncidentTicket, receivedAt: number) => {
    if (current.current.incidentId !== ticket.id) return;
    const offset = clockOffset(ticket.serverNow, receivedAt);
    switch (ticket.status) {
      case 'alert_sent':
        update({ phase: 'alert', offline: false, offset, priority: ticket.priority, alertSentByServer: true, busy: false });
        break;
      case 'cancelled':
        setState(idle);
        setNotice('Alerte annulée. Bonne route.');
        break;
      case 'claim_sent':
        setState(idle);
        setNotice('Déclaration envoyée à votre assureur.');
        break;
      case 'dismissed':
        setState(idle);
        setNotice('Incident ignoré. Le clip reste sur le téléphone.');
        break;
      default:
        update({ offline: false, offset, priority: ticket.priority, deadlineAt: ticket.deadlineAt ?? current.current.deadlineAt });
    }
  }, [update]);

  const report = useCallback(async () => {
    const { incidentId, collision } = current.current;
    if (!incidentId || !collision) return;
    try {
      const ticket = await latest.current.api.reportIncident({ incidentId, collision, profile: latest.current.profile });
      apply(ticket, Date.now());
    } catch {
      update({ offline: true });
    }
  }, [apply, update]);

  /** Observations facultatives de l'IA : elles peuvent seulement accélérer l'alerte (RG01). */
  const observe = useCallback(async (incidentId: string) => {
    let observation: Observation | null = null;
    try {
      observation = await latest.current.observations.observe(incidentId);
    } catch {
      return;
    }
    if (!observation || current.current.incidentId !== incidentId || current.current.phase !== 'severe') return;
    update({ observation });
    if (!observation.unresponsive) return;
    if (current.current.offline) {
      const deadline = current.current.deadlineAt ?? Date.now() + LOCAL_COUNTDOWN_MS;
      update({ deadlineAt: shortenOnly(deadline, Date.now() + OFFLINE_ESCALATED_MS), priority: 'high' });
      return;
    }
    try {
      apply(await latest.current.api.escalateIncident(incidentId, observation), Date.now());
    } catch {
      update({ priority: 'high' });
    }
  }, [apply, update]);

  /** Caméra du membre 1 : clip arrière, puis habitacle si les occupants ont donné leur accord. */
  const film = useCallback(async (incidentId: string, severe: boolean) => {
    const camera = dashcam.current;
    if (!camera) {
      if (severe) update({ cabin: 'failed' });
      return;
    }
    try {
      await camera.preserveRear(incidentId);
    } catch (error) {
      setNotice(`Clip arrière : ${message(error)}`);
    }
    if (!severe) return;
    if (!latest.current.profile.cabinConsent) {
      update({ cabin: 'no-consent' });
      return;
    }
    update({ cabin: 'recording' });
    void observe(incidentId);
    try {
      await camera.captureFront(incidentId, 'severe', true);
      if (current.current.incidentId === incidentId) update({ cabin: 'saved' });
    } catch {
      if (current.current.incidentId === incidentId) update({ cabin: 'failed' });
    } finally {
      // La capture avant arrête le tampon arrière : on le relance si le trajet continue.
      if (latest.current.tripActive) camera.startRear().catch(() => {});
    }
  }, [dashcam, observe, update]);

  const start = useCallback((collision: CollisionEvent) => {
    if (current.current.phase !== 'idle') return; // un incident à la fois
    const incidentId = newIncidentId();
    const severe = collision.severity === 'severe';
    const next: FlowState = {
      ...idle,
      phase: severe ? 'severe' : 'minor',
      incidentId,
      collision,
      // Compte à rebours affiché tout de suite, remplacé par celui du serveur dès sa réponse.
      deadlineAt: severe ? Date.now() + LOCAL_COUNTDOWN_MS : undefined,
      offline: true,
      cabin: severe ? 'waiting' : 'no-consent',
    };
    current.current = next;
    setState(next);
    setNotice('');
    void report();
    void film(incidentId, severe);
  }, [film, report]);

  // Détections du membre 2, prises en compte seulement pendant un trajet.
  useEffect(() => {
    if (!tripActive) return;
    return detection.collision.on(start);
  }, [tripActive, start]);

  // Horloge d'affichage et suivi du serveur pendant le compte à rebours.
  useEffect(() => {
    if (state.phase !== 'severe') return;
    const tick = setInterval(() => setNow(Date.now()), 250);
    const poll = setInterval(() => {
      const { incidentId, offline } = current.current;
      if (!incidentId) return;
      if (offline) {
        void report();
        return;
      }
      latest.current.api.getIncident(incidentId)
        .then(ticket => apply(ticket, Date.now()))
        .catch(() => update({ offline: true }));
    }, 1_000);
    return () => { clearInterval(tick); clearInterval(poll); };
  }, [state.phase, apply, report, update]);

  const remaining = state.deadlineAt === undefined ? 0 : remainingMs(state.deadlineAt, state.offset, now);

  // Hors connexion, le téléphone ne peut pas envoyer le SMS : on passe à l'écran d'appel.
  useEffect(() => {
    if (state.phase === 'severe' && state.offline && remaining === 0) {
      update({ phase: 'alert', alertSentByServer: false });
    }
  }, [state.phase, state.offline, remaining, update]);

  /** « Je vais bien ». */
  const cancel = useCallback(async () => {
    const { incidentId, offline, busy } = current.current;
    if (!incidentId || busy) return;
    if (offline) {
      setState(idle);
      setNotice('Alerte annulée sur le téléphone.');
      latest.current.api.cancelIncident(incidentId).catch(() => {});
      return;
    }
    update({ busy: true });
    try {
      apply(await latest.current.api.cancelIncident(incidentId), Date.now());
    } catch (error) {
      try {
        apply(await latest.current.api.getIncident(incidentId), Date.now());
      } catch {
        // Serveur injoignable : on garde l'annulation locale.
        setState(idle);
        setNotice('Alerte annulée sur le téléphone. Le serveur sera prévenu dès que possible.');
        return;
      }
      update({ busy: false, error: message(error) });
    }
  }, [apply, update]);

  /** Accident mineur : déclaration après confirmation du conducteur (RG03). */
  const declareClaim = useCallback(async (towTruck: boolean) => {
    const { incidentId, busy } = current.current;
    if (!incidentId || busy) return;
    update({ busy: true, error: undefined });
    try {
      if (current.current.offline) await report();
      const ticket = await latest.current.api.submitClaim(incidentId, { towTruck });
      const clips = (await listClips()).filter(clip => clip.incidentId === incidentId);
      await Promise.all(clips.map(clip => queueClip(clip)));
      void runUploadQueue(latest.current.api.resolveUploadTarget).catch(() => {});
      apply(ticket, Date.now());
    } catch (error) {
      update({ busy: false, error: `Envoi impossible : ${message(error)}. Réessayez.` });
    }
  }, [apply, report, update]);

  const dismiss = useCallback(async () => {
    const { incidentId } = current.current;
    setState(idle);
    setNotice('Incident ignoré. Le clip reste sur le téléphone.');
    if (incidentId) latest.current.api.dismissIncident(incidentId).catch(() => {});
  }, []);

  const callEmergency = useCallback(() => {
    const number = latest.current.profile.emergencyNumber;
    if (number) void Linking.openURL(`tel:${number}`);
  }, []);

  const closeAlert = useCallback(() => setState(idle), []);

  return { state, remaining, notice, setNotice, cancel, declareClaim, dismiss, callEmergency, closeAlert };
}
