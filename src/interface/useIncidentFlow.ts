import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AppState } from 'react-native';
import { listClips, newIncidentId, queueClip, runUploadQueue, type Dashcam } from '../video';
import { detection } from '../shared/detection';
import type { IncidentApi } from '../shared/incidentApi';
import type { ObservationProvider } from '../shared/observations';
import type { CollisionEvent, DriverProfile, IncidentTicket, Observation, Priority } from '../shared/types';
import { clockOffset, LOCAL_COUNTDOWN_MS, remainingMs, shortenOnly } from './logic/countdown';
import { alertRecipients, alertSmsText, AUTO_CALL_DELAY_MS, emergencyCallNumber, sendToContacts, unsentRecipients, waitForServerSms, type CallAttempt, type PhoneSms } from './logic/emergency';
import { call, canSendSms, requestEmergencyPermissions, sendSms, setIncidentScreen } from './emergencyNative';
import { clearPendingIncident, loadPendingIncident, savePendingIncident, type PendingIncident } from './pendingIncident';
import { completeEmergencyAction, pendingEmergencyActions, queueEmergencyAction } from './pendingEmergencyActions';

export type FlowPhase = 'idle' | 'severe' | 'minor' | 'alert';
export type CabinState = 'waiting' | 'recording' | 'saved' | 'failed' | 'no-consent';
export type AutoCall = { state: 'off' | 'cancelled' } | { state: 'pending'; at: number; number: string } |
  { state: 'requesting'; number: string } | { state: CallAttempt; number: string };

export type FlowState = {
  phase: FlowPhase;
  incidentId?: string;
  tripId?: string;
  collision?: CollisionEvent;
  /** Échéance d'alerte sur l'horloge du téléphone, ajustée uniquement à la baisse. */
  deadlineAt?: number;
  /** Dernière requête en échec ou serveur encore inconnu. */
  offline: boolean;
  reported?: boolean;
  priority: Priority;
  observation?: Observation | null;
  cabin: CabinState;
  serverSms?: IncidentTicket['smsStatus'];
  serverRecipients: string[];
  phoneRecipients: string[];
  retryRecipients: string[];
  smsAttempted?: boolean;
  callAttempted?: boolean;
  phoneSms: PhoneSms;
  autoCall: AutoCall;
  busy: boolean;
  error?: string;
};

const idle: FlowState = {
  phase: 'idle', offline: false, priority: 'normal', cabin: 'waiting', busy: false,
  phoneSms: 'off', autoCall: { state: 'off' }, serverRecipients: [], phoneRecipients: [], retryRecipients: [],
};
const OFFLINE_ESCALATED_MS = 10_000;
const RESUME_ALERT_MS = 5 * 60_000;

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Déroulement d'un incident, de la détection à l'alerte ou à la déclaration.
 * Le serveur fait foi pour le compte à rebours ; le téléphone prend le relais hors connexion.
 */
/** Incident retrouvé au redémarrage de l'application (F15). */
export type Recovery = PendingIncident & { status?: IncidentTicket['status']; busy: boolean; error?: string };

export function useIncidentFlow({ api, demoApi, observations, profile, dashcam, tripActive, tripId }: {
  api: IncidentApi;
  demoApi: IncidentApi;
  observations: ObservationProvider;
  profile: DriverProfile;
  dashcam: RefObject<Dashcam | null>;
  tripActive: boolean;
  /** Trajet en cours, pour rattacher l'incident côté serveur. */
  tripId?: string;
}) {
  const [state, setState] = useState<FlowState>(idle);
  const [now, setNow] = useState(Date.now());
  const [notice, setNotice] = useState('');
  const current = useRef(state);
  const [recovery, setRecovery] = useState<Recovery>();
  const latest = useRef({ profile, tripActive, api, demoApi, observations, tripId });
  latest.current = { profile, tripActive, api, demoApi, observations, tripId };
  const server = useCallback(() => current.current.collision?.simulated ? latest.current.demoApi : latest.current.api, []);

  const commit = useCallback((next: FlowState) => {
    const previous = current.current;
    current.current = next;
    setState(next);
    if (next.incidentId && next.collision && !next.collision.simulated) {
      const callAt = next.autoCall.state === 'pending' ? next.autoCall.at : undefined;
      const previousCallAt = previous.autoCall.state === 'pending' ? previous.autoCall.at : undefined;
      if (previous.incidentId !== next.incidentId || previous.deadlineAt !== next.deadlineAt
        || previous.smsAttempted !== next.smsAttempted || previous.callAttempted !== next.callAttempted || previousCallAt !== callAt
        || previous.phoneRecipients !== next.phoneRecipients || previous.retryRecipients !== next.retryRecipients) {
        void savePendingIncident({
          incidentId: next.incidentId, severity: next.collision.severity, detectedAt: next.collision.detectedAt,
          tripId: next.tripId, collision: next.collision, deadlineAt: next.deadlineAt,
          smsAttempted: next.smsAttempted, callAttempted: next.callAttempted, callAt,
          phoneRecipients: next.phoneRecipients, retryRecipients: next.retryRecipients,
        }).catch(() => {});
      }
    } else if (previous.incidentId && !previous.collision?.simulated && next.phase === 'idle') {
      void clearPendingIncident().catch(() => {});
    }
  }, []);

  const update = useCallback((change: Partial<FlowState>, incidentId?: string) => {
    if (incidentId && current.current.incidentId !== incidentId) return;
    commit({ ...current.current, ...change });
  }, [commit]);

  /** Applique une réponse du serveur à l'incident en cours. */
  const apply = useCallback((ticket: IncidentTicket, receivedAt: number) => {
    if (current.current.incidentId !== ticket.id) return;
    switch (ticket.status) {
      case 'cancelled':
        commit(idle);
        setNotice('Alerte annulée. Bonne route.');
        break;
      case 'claim_sent':
        commit(idle);
        setNotice('Déclaration envoyée à votre assureur.');
        break;
      case 'dismissed':
        commit(idle);
        setNotice('Incident ignoré. Le clip reste sur le téléphone.');
        break;
      default: {
        const currentDeadline = current.current.deadlineAt;
        const trusted = server().live === true;
        const proposed = ticket.deadlineAt === undefined ? currentDeadline : ticket.deadlineAt - clockOffset(ticket.serverNow, receivedAt);
        update({
          offline: !trusted && !current.current.collision?.simulated,
          reported: true,
          priority: current.current.priority === 'high' ? 'high' : ticket.priority,
          deadlineAt: currentDeadline === undefined || proposed === undefined ? proposed : shortenOnly(currentDeadline, proposed),
          serverSms: trusted ? ticket.smsStatus : undefined,
          serverRecipients: trusted ? ticket.smsRecipients ?? [] : [],
        }, ticket.id);
      }
    }
  }, [commit, server, update]);

  const reporting = useRef(new Map<string, Promise<void>>());
  const report = useCallback(() => {
    const { incidentId, collision, tripId } = current.current;
    if (!incidentId || !collision) return;
    const existing = reporting.current.get(incidentId);
    if (existing) return existing;
    const incidentApi = server();
    const request = incidentApi.reportIncident({
      incidentId,
      tripId,
      collision,
      profile: latest.current.profile,
    }).then(async ticket => {
      apply(ticket, Date.now());
      const observation = current.current.incidentId === incidentId ? current.current.observation : null;
      if (ticket.status === 'countdown' && observation?.unresponsive) {
        await incidentApi.escalateIncident(incidentId, observation).then(result => apply(result, Date.now())).catch(() => {});
      }
    }, () => update({ offline: true }, incidentId)).finally(() => reporting.current.delete(incidentId));
    reporting.current.set(incidentId, request);
    return request;
  }, [apply, server, update]);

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
    const deadline = current.current.deadlineAt ?? Date.now() + LOCAL_COUNTDOWN_MS;
    update({ deadlineAt: shortenOnly(deadline, Date.now() + OFFLINE_ESCALATED_MS), priority: 'high' }, incidentId);
    if (current.current.reported) {
      await server().escalateIncident(incidentId, observation).then(ticket => apply(ticket, Date.now())).catch(() => {});
    }
  }, [apply, server, update]);

  /** F11 : les clips de l'incident partent vers le serveur, en reprenant après une coupure. */
  const upload = useCallback(async (incidentId: string) => {
    if (current.current.incidentId === incidentId && current.current.collision?.simulated) return;
    try {
      const clips = (await listClips()).filter(clip => clip.incidentId === incidentId);
      await Promise.all(clips.map(clip => queueClip(clip)));
      const { api: server } = latest.current;
      await runUploadQueue(server.resolveUploadTarget, false, clip => server.clipUploaded?.(clip));
    } catch {
      // Les clips restent sur le téléphone ; la file réessaiera au prochain démarrage de trajet.
    }
  }, []);

  /** Caméra : clip arrière, puis habitacle si les occupants ont donné leur accord. */
  const film = useCallback(async (incidentId: string, severe: boolean, simulated: boolean) => {
    const camera = dashcam.current;
    if (!camera) {
      if (severe) update({ cabin: 'failed' }, incidentId);
      return;
    }
    try {
      await camera.preserveRear(incidentId);
    } catch (error) {
      setNotice(`Clip arrière : ${message(error)}`);
    }
    // Accident mineur : rien ne part avant la confirmation du conducteur (RG03).
    if (!severe) return;
    if (!latest.current.profile.cabinConsent) {
      update({ cabin: 'no-consent' }, incidentId);
      if (!simulated) void upload(incidentId);
      return;
    }
    update({ cabin: 'recording' }, incidentId);
    if (simulated) void observe(incidentId);
    try {
      await camera.captureFront(incidentId, 'severe', true);
      if (current.current.incidentId === incidentId) update({ cabin: 'saved' });
    } catch {
      if (current.current.incidentId === incidentId) update({ cabin: 'failed' });
    } finally {
      // La capture avant arrête le tampon arrière : on le relance si le trajet continue.
      if (latest.current.tripActive) camera.startRear().catch(() => {});
      // Accident grave : clips arrière et habitacle envoyés sans attendre (preuves, F11).
      if (!simulated) void upload(incidentId);
    }
  }, [dashcam, observe, update, upload]);

  const start = useCallback((collision: CollisionEvent) => {
    if (current.current.phase !== 'idle') return; // un incident à la fois
    const incidentId = newIncidentId();
    const severe = collision.severity === 'severe';
    const next: FlowState = {
      ...idle,
      phase: severe ? 'severe' : 'minor',
      incidentId,
      tripId: latest.current.tripId,
      collision,
      // Compte à rebours affiché tout de suite, remplacé par celui du serveur dès sa réponse.
      deadlineAt: severe ? Date.now() + LOCAL_COUNTDOWN_MS : undefined,
      offline: true,
      cabin: severe ? 'waiting' : 'no-consent',
    };
    setNow(Date.now());
    commit(next);
    setNotice('');
    void report();
    void film(incidentId, severe, collision.simulated === true);
  }, [commit, film, report]);

  // Détections du membre 2, prises en compte seulement pendant un trajet.
  useEffect(() => {
    if (!tripActive) return;
    return detection.collision.on(start);
  }, [tripActive, start]);

  // L'horloge locale continue même si le serveur répond sans faire avancer l'incident.
  const timing = state.phase === 'severe' || state.phase === 'alert';
  useEffect(() => {
    if (!timing) return;
    const incidentId = state.incidentId!;
    const tick = setInterval(() => setNow(Date.now()), 250);
    let polling = false;
    const poll = setInterval(async () => {
      const active = current.current;
      if (polling || active.incidentId !== incidentId || (!server().live && !active.collision?.simulated)
        || active.serverSms === 'accepted' || active.serverSms === 'partial' || active.serverSms === 'failed') return;
      polling = true;
      try {
        if (current.current.reported) apply(await server().getIncident(incidentId), Date.now());
        else await report();
      } catch {
        update({ offline: true }, incidentId);
      } finally {
        polling = false;
      }
    }, 1_000);
    const appState = AppState.addEventListener('change', status => {
      if (status === 'active') setNow(Date.now());
    });
    return () => { clearInterval(tick); clearInterval(poll); appState.remove(); };
  }, [timing, state.incidentId, apply, report, server, update]);

  const remaining = state.deadlineAt === undefined ? 0 : remainingMs(state.deadlineAt, 0, now);

  useEffect(() => {
    if (remaining !== 0 || current.current.phase !== 'severe' || current.current.busy) return;
    const active = current.current;
    const { profile: driver } = latest.current;
    const number = emergencyCallNumber(driver);
    const autoCall = active.autoCall.state !== 'off' ? active.autoCall
      : driver.autoAlerts && !active.collision?.simulated && !active.callAttempted && number
        ? { state: 'pending' as const, at: (active.deadlineAt ?? now) + AUTO_CALL_DELAY_MS, number } : idle.autoCall;
    update({ phase: 'alert', autoCall });
  }, [state.phase, state.busy, remaining, now, update]);

  const syncing = useRef(false);
  const syncEmergencyActions = useCallback(async () => {
    const { api: backend } = latest.current;
    if (syncing.current || !backend.live) return;
    syncing.current = true;
    try {
      for (const action of pendingEmergencyActions()) {
        try {
          if (action.kind === 'sms') {
            if (!backend.confirmPhoneSms) continue;
            await backend.confirmPhoneSms(action.incidentId, action.recipients);
          } else {
            let ticket: IncidentTicket;
            try {
              ticket = await backend.cancelIncident(action.incidentId);
            } catch {
              ticket = await backend.getIncident(action.incidentId);
            }
            if (ticket.status === 'cancelled') {
              setNotice('Annulation confirmée par le serveur.');
            } else if (ticket.status === 'alert_sent' || (ticket.deadlineAt !== undefined && ticket.deadlineAt <= ticket.serverNow)) {
              setNotice('Le serveur a reçu l’annulation après l’échéance. Vérifiez auprès de vos contacts.');
            } else {
              continue;
            }
          }
          completeEmergencyAction(action);
        } catch {
          // On réessaie avec le même identifiant, y compris après un redémarrage.
        }
      }
    } finally {
      syncing.current = false;
    }
  }, []);

  useEffect(() => {
    if (!api.live) return;
    void syncEmergencyActions();
    const timer = setInterval(() => void syncEmergencyActions(), 5_000);
    const appState = AppState.addEventListener('change', status => {
      if (status === 'active') void syncEmergencyActions();
    });
    return () => { clearInterval(timer); appState.remove(); };
  }, [api, syncEmergencyActions]);

  /** « Je vais bien ». */
  const cancel = useCallback(async () => {
    const { incidentId, phase } = current.current;
    if (!incidentId || phase !== 'severe') return;
    const backend = server();
    if (backend.live) {
      try {
        queueEmergencyAction({ kind: 'cancel', incidentId, at: Date.now() });
        setNotice('Alerte arrêtée sur le téléphone. Annulation serveur en attente de confirmation.');
        void syncEmergencyActions();
      } catch {
        setNotice('Alerte arrêtée sur le téléphone. Impossible de sauvegarder l’annulation serveur.');
        void backend.cancelIncident(incidentId).then(() => setNotice('Annulation confirmée par le serveur.')).catch(() => {});
      }
    } else {
      setNotice('Alerte arrêtée sur le téléphone.');
      void backend.cancelIncident(incidentId).catch(() => {});
    }
    commit(idle);
  }, [commit, server, syncEmergencyActions]);

  /** Accident mineur : déclaration après confirmation du conducteur (RG03). */
  const declareClaim = useCallback(async (towTruck: boolean) => {
    const { incidentId, busy } = current.current;
    if (!incidentId || busy) return;
    update({ busy: true, error: undefined });
    try {
      if (current.current.offline) await report();
      const ticket = await server().submitClaim(incidentId, { towTruck });
      void upload(incidentId);
      apply(ticket, Date.now());
    } catch (error) {
      update({ busy: false, error: `Envoi impossible : ${message(error)}. Réessayez.` });
    }
  }, [apply, report, server, update, upload]);

  const dismiss = useCallback(async () => {
    const { incidentId } = current.current;
    const backend = server();
    commit(idle);
    setNotice('Incident ignoré. Le clip reste sur le téléphone.');
    if (incidentId) backend.dismissIncident(incidentId).catch(() => {});
  }, [commit, server]);

  /** Appel des secours : direct et sur haut-parleur si Android le permet, sinon clavier prérempli. */
  const placeCall = useCallback((number: string, dialer: boolean) => {
    const { incidentId, collision } = current.current;
    if (collision?.simulated || current.current.autoCall.state === 'requesting') return;
    if (incidentId) update({ callAttempted: true, autoCall: { state: 'requesting', number } }, incidentId);
    void call(number, dialer).then(result => {
      if (incidentId) update({ autoCall: { state: result, number } }, incidentId);
      else if (result === 'failed') setNotice(`Appel au ${number} impossible.`);
    });
  }, [update]);

  const callEmergency = useCallback(() => {
    const number = emergencyCallNumber(latest.current.profile);
    if (number) placeCall(number, true);
  }, [placeCall]);

  const closeAlert = useCallback(() => commit(idle), [commit]);

  // Écran d'incident visible sans déverrouiller le téléphone, et écran rallumé.
  const incidentActive = state.phase !== 'idle';
  useEffect(() => {
    setIncidentScreen(incidentActive);
  }, [incidentActive]);
  useEffect(() => () => setIncidentScreen(false), []);

  /** Une action explicite est nécessaire : un choc ou un déplacement peut arriver sans intervention. */
  const cancelAutoCall = useCallback(() => {
    if (current.current.autoCall.state === 'pending') update({ callAttempted: true, autoCall: { state: 'cancelled' } });
  }, [update]);

  const dispatchSms = useCallback(async (recipients: string[], retry = false) => {
    const { incidentId, collision, phoneSms, phoneRecipients } = current.current;
    if (!incidentId || collision?.simulated || phoneSms === 'sending' || !recipients.length) return;
    if (!unsentRecipients(recipients, phoneRecipients, current.current.serverRecipients).length) return;
    update({ phoneSms: 'sending', retryRecipients: [] }, incidentId);
    if (retry && !canSendSms()) await requestEmergencyPermissions();
    if (current.current.incidentId !== incidentId) return;
    const pending = unsentRecipients(recipients, phoneRecipients, current.current.serverRecipients);
    if (!pending.length) {
      update({ phoneSms }, incidentId);
      return;
    }
    if (!canSendSms()) {
      update({ phoneSms: 'unavailable', retryRecipients: pending }, incidentId);
      return;
    }
    update({ smsAttempted: true }, incidentId);
    const result = await sendToContacts(pending, alertSmsText(latest.current.profile, collision), sendSms);
    const accepted = [...new Set([...phoneRecipients, ...result.sent])];
    update({
      phoneSms: accepted.length && result.status !== 'sent' ? 'partial' : result.status,
      phoneRecipients: accepted, retryRecipients: result.failed,
    }, incidentId);
    if (result.sent.length && latest.current.api.live) {
      try {
        queueEmergencyAction({ kind: 'sms', incidentId, recipients: result.sent, at: Date.now() });
        void syncEmergencyActions();
      } catch {
        void latest.current.api.confirmPhoneSms?.(incidentId, result.sent).catch(() => {});
      }
    }
  }, [syncEmergencyActions, update]);

  useEffect(() => {
    const active = current.current;
    const driver = latest.current.profile;
    if (active.phase !== 'alert' || active.collision?.simulated || !driver.autoAlerts) return;
    if (active.autoCall.state === 'pending' && now >= active.autoCall.at) {
      placeCall(active.autoCall.number, AppState.currentState === 'active');
    }
    if (active.smsAttempted || active.phoneSms !== 'off') return;
    if (waitForServerSms(active.serverSms, active.offline, active.deadlineAt ?? now, now)) return;
    const pending = unsentRecipients(alertRecipients(driver), active.serverRecipients);
    if (pending.length) void dispatchSms(pending);
  }, [state, now, dispatchSms, placeCall]);

  /** F15 : au démarrage, un incident enregistré avant une extinction est proposé au conducteur. */
  const checkRecovery = useCallback(async () => {
    const pending = await loadPendingIncident().catch(() => null);
    if (!pending || pending.collision?.simulated || current.current.phase !== 'idle') return;
    if (pendingEmergencyActions().some(action => action.kind === 'cancel' && action.incidentId === pending.incidentId)) {
      void clearPendingIncident().catch(() => {});
      return;
    }
    if (pending.collision && pending.severity === 'severe' && Date.now() - pending.detectedAt <= RESUME_ALERT_MS) {
      const number = emergencyCallNumber(latest.current.profile);
      const recipients = alertRecipients(latest.current.profile);
      const accepted = pending.phoneRecipients ?? [];
      const confirmed = recipients.length - unsentRecipients(recipients, accepted).length;
      const deadlineAt = pending.deadlineAt ?? pending.detectedAt + LOCAL_COUNTDOWN_MS;
      commit({
        ...idle, phase: 'severe', incidentId: pending.incidentId, tripId: pending.tripId, deadlineAt, offline: !latest.current.api.live,
        collision: pending.collision,
        phoneSms: confirmed ? (confirmed === recipients.length ? 'sent' : 'partial') : pending.smsAttempted ? 'unknown' : 'off',
        smsAttempted: pending.smsAttempted, phoneRecipients: accepted, retryRecipients: pending.retryRecipients ?? [],
        serverSms: latest.current.api.live ? 'pending' : undefined,
        callAttempted: pending.callAttempted,
        autoCall: pending.callAt && !pending.callAttempted && number
          ? { state: 'pending', at: pending.callAt, number } : idle.autoCall,
      });
      setNow(Date.now());
      void report();
      return;
    }
    setRecovery({ ...pending, busy: false });
    try {
      const ticket = await latest.current.api.getIncident(pending.incidentId);
      setRecovery(previous => previous && { ...previous, status: ticket.status });
    } catch {
      // Serveur fictif ou hors connexion : la question reste posée, sans état serveur.
    }
  }, [commit, report]);

  const finishRecovery = useCallback((note: string) => {
    void clearPendingIncident().catch(() => {});
    setRecovery(undefined);
    setNotice(note);
  }, []);

  /** « Je vais bien » après le redémarrage : annule l'alerte si elle n'est pas encore partie. */
  const recoveryOk = useCallback(async () => {
    const pending = recovery;
    if (!pending) return;
    if (pending.status === 'countdown' || (pending.severity === 'severe' && !pending.status)) {
      setRecovery({ ...pending, busy: true, error: undefined });
      try {
        await latest.current.api.cancelIncident(pending.incidentId);
        finishRecovery('Alerte annulée. Bonne route.');
      } catch (error) {
        setRecovery({ ...pending, busy: false, error: message(error) });
      }
      return;
    }
    finishRecovery(pending.status === 'alert_sent'
      ? 'Une alerte est enregistrée. Vérifiez auprès de vos contacts s’ils ont reçu le SMS.'
      : 'Content que vous alliez bien.');
  }, [recovery, finishRecovery]);

  /** Déclaration de sinistre après le redémarrage (confirmée par le conducteur, RG03). */
  const recoveryClaim = useCallback(async (towTruck: boolean) => {
    const pending = recovery;
    if (!pending) return;
    setRecovery({ ...pending, busy: true, error: undefined });
    try {
      await latest.current.api.submitClaim(pending.incidentId, { towTruck });
      void upload(pending.incidentId);
      finishRecovery('Déclaration envoyée à votre assureur.');
    } catch (error) {
      setRecovery({ ...pending, busy: false, error: `Envoi impossible : ${message(error)}` });
    }
  }, [recovery, finishRecovery, upload]);

  return {
    state, remaining, now, notice, setNotice, cancel, declareClaim, dismiss, callEmergency, closeAlert,
    cancelAutoCall, retryPhoneSms: () => void dispatchSms(current.current.retryRecipients, true),
    recovery, checkRecovery, recoveryOk, recoveryClaim,
    dismissRecovery: () => finishRecovery(''),
    /** Relance les envois en attente (au démarrage d'un trajet, par exemple). */
    retryUploads: () => runUploadQueue(latest.current.api.resolveUploadTarget, false, clip => latest.current.api.clipUploaded?.(clip)).catch(() => {}),
  };
}
