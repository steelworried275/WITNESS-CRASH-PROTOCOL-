import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Accelerometer } from 'expo-sensors';
import { listClips, newIncidentId, queueClip, runUploadQueue, type Dashcam } from '../video';
import { detection } from '../shared/detection';
import type { IncidentApi } from '../shared/incidentApi';
import type { ObservationProvider } from '../shared/observations';
import type { CollisionEvent, DriverProfile, IncidentTicket, Observation, Priority } from '../shared/types';
import { clockOffset, LOCAL_COUNTDOWN_MS, remainingMs, shortenOnly } from './logic/countdown';
import { alertRecipients, alertSmsText, AUTO_CALL_DELAY_MS, autoCallTarget, phoneMoved, type Acceleration } from './logic/emergency';
import { call, canCall, canSendSms, sendSms, setIncidentScreen } from './emergencyNative';
import { clearPendingIncident, loadPendingIncident, savePendingIncident, type PendingIncident } from './pendingIncident';

export type FlowPhase = 'idle' | 'severe' | 'minor' | 'alert';
export type CabinState = 'waiting' | 'recording' | 'saved' | 'failed' | 'no-consent';
/** SMS envoyés par le téléphone lui-même, après l'alerte. */
export type PhoneSms = 'off' | 'sending' | 'sent' | 'partial' | 'failed' | 'unavailable';
/** Appel automatique du premier contact si personne ne réagit après l'alerte. */
export type AutoCall = { state: 'off' } | { state: 'pending'; at: number; name: string } |
  { state: 'cancelled'; reason: string } | { state: 'done'; name: string };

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
  phoneSms: PhoneSms;
  autoCall: AutoCall;
  busy: boolean;
  error?: string;
};

const idle: FlowState = {
  phase: 'idle', offset: 0, offline: false, priority: 'normal', cabin: 'waiting', busy: false,
  phoneSms: 'off', autoCall: { state: 'off' },
};
const OFFLINE_ESCALATED_MS = 10_000;

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Déroulement d'un incident, de la détection à l'alerte ou à la déclaration.
 * Le serveur fait foi pour le compte à rebours ; le téléphone prend le relais hors connexion.
 */
/** Incident retrouvé au redémarrage de l'application (F15). */
export type Recovery = PendingIncident & { status?: IncidentTicket['status']; busy: boolean; error?: string };

export function useIncidentFlow({ api, observations, profile, dashcam, tripActive, tripId }: {
  api: IncidentApi;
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
  current.current = state;
  const [recovery, setRecovery] = useState<Recovery>();
  const latest = useRef({ profile, tripActive, api, observations, tripId });
  latest.current = { profile, tripActive, api, observations, tripId };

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
      const ticket = await latest.current.api.reportIncident({
        incidentId,
        tripId: latest.current.tripId,
        collision,
        profile: latest.current.profile,
      });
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

  /** F11 : les clips de l'incident partent vers le serveur, en reprenant après une coupure. */
  const upload = useCallback(async (incidentId: string) => {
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
    // Accident mineur : rien ne part avant la confirmation du conducteur (RG03).
    if (!severe) return;
    if (!latest.current.profile.cabinConsent) {
      update({ cabin: 'no-consent' });
      void upload(incidentId);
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
      // Accident grave : clips arrière et habitacle envoyés sans attendre (preuves, F11).
      void upload(incidentId);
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
      collision,
      // Compte à rebours affiché tout de suite, remplacé par celui du serveur dès sa réponse.
      deadlineAt: severe ? Date.now() + LOCAL_COUNTDOWN_MS : undefined,
      offline: true,
      cabin: severe ? 'waiting' : 'no-consent',
    };
    current.current = next;
    setState(next);
    setNotice('');
    void savePendingIncident({
      incidentId,
      severity: collision.severity,
      detectedAt: collision.detectedAt,
      tripId: latest.current.tripId,
    }).catch(() => {});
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
      void upload(incidentId);
      apply(ticket, Date.now());
    } catch (error) {
      update({ busy: false, error: `Envoi impossible : ${message(error)}. Réessayez.` });
    }
  }, [apply, report, update, upload]);

  const dismiss = useCallback(async () => {
    const { incidentId } = current.current;
    setState(idle);
    setNotice('Incident ignoré. Le clip reste sur le téléphone.');
    if (incidentId) latest.current.api.dismissIncident(incidentId).catch(() => {});
  }, []);

  /** Appel des secours : direct et sur haut-parleur si Android le permet, sinon clavier prérempli. */
  const callEmergency = useCallback(() => {
    const number = latest.current.profile.emergencyNumber;
    if (number) call(number);
  }, []);

  const closeAlert = useCallback(() => setState(idle), []);

  // Écran d'incident visible sans déverrouiller le téléphone, et écran rallumé.
  const incidentActive = state.phase !== 'idle';
  useEffect(() => {
    setIncidentScreen(incidentActive);
  }, [incidentActive]);
  useEffect(() => () => setIncidentScreen(false), []);

  /** L'appel automatique n'a pas lieu : quelqu'un a réagi. */
  const cancelAutoCall = useCallback((reason = 'Appel automatique annulé.') => {
    if (current.current.autoCall.state === 'pending') update({ autoCall: { state: 'cancelled', reason } });
  }, [update]);

  // À l'alerte : SMS depuis la carte SIM (sans internet), puis appel automatique si personne ne réagit.
  const alertedIncident = state.phase === 'alert' ? state.incidentId : undefined;
  useEffect(() => {
    if (!alertedIncident) return;
    const { profile: driver } = latest.current;
    if (!driver.autoAlerts) return;
    const target = autoCallTarget(driver);
    if (target && canCall()) {
      update({ autoCall: { state: 'pending', at: Date.now() + AUTO_CALL_DELAY_MS, name: target.name } });
    }
    const recipients = alertRecipients(driver);
    if (!recipients.length) return;
    if (!canSendSms()) {
      update({ phoneSms: 'unavailable' });
      return;
    }
    update({ phoneSms: 'sending' });
    const text = alertSmsText(driver, current.current.collision);
    void Promise.allSettled(recipients.map(number => sendSms(number, text))).then(results => {
      if (current.current.incidentId !== alertedIncident) return;
      const sent = results.filter(result => result.status === 'fulfilled').length;
      update({ phoneSms: sent === results.length ? 'sent' : sent ? 'partial' : 'failed' });
    });
  }, [alertedIncident, update]);

  // Compte à rebours de l'appel automatique ; un mouvement du téléphone l'annule.
  const autoCallPending = state.autoCall.state === 'pending';
  useEffect(() => {
    if (!autoCallPending) return;
    const tick = setInterval(() => {
      const pending = current.current.autoCall;
      setNow(Date.now());
      if (pending.state !== 'pending' || Date.now() < pending.at) return;
      const target = autoCallTarget(latest.current.profile);
      if (!target) return;
      update({ autoCall: { state: 'done', name: pending.name } });
      call(target.phone);
    }, 250);
    let reference: Acceleration | undefined;
    let subscription: { remove(): void } | undefined;
    try {
      Accelerometer.setUpdateInterval(200);
      subscription = Accelerometer.addListener(sample => {
        if (!reference) {
          reference = sample;
          return;
        }
        if (phoneMoved(reference, sample)) cancelAutoCall('Téléphone bougé : appel automatique annulé.');
      });
    } catch {
      // Sans accéléromètre : seul le bouton annule l'appel.
    }
    return () => { clearInterval(tick); subscription?.remove(); };
  }, [autoCallPending, cancelAutoCall, update]);

  // L'incident est terminé : plus rien à proposer au prochain démarrage (F15).
  const previousPhase = useRef<FlowPhase>('idle');
  useEffect(() => {
    if (previousPhase.current !== 'idle' && state.phase === 'idle') void clearPendingIncident().catch(() => {});
    previousPhase.current = state.phase;
  }, [state.phase]);

  /** F15 : au démarrage, un incident enregistré avant une extinction est proposé au conducteur. */
  const checkRecovery = useCallback(async () => {
    const pending = await loadPendingIncident().catch(() => null);
    if (!pending) return;
    setRecovery({ ...pending, busy: false });
    try {
      const ticket = await latest.current.api.getIncident(pending.incidentId);
      setRecovery(previous => previous && { ...previous, status: ticket.status });
    } catch {
      // Serveur fictif ou hors connexion : la question reste posée, sans état serveur.
    }
  }, []);

  const finishRecovery = useCallback((note: string) => {
    void clearPendingIncident().catch(() => {});
    setRecovery(undefined);
    setNotice(note);
  }, []);

  /** « Je vais bien » après le redémarrage : annule l'alerte si elle n'est pas encore partie. */
  const recoveryOk = useCallback(async () => {
    const pending = recovery;
    if (!pending) return;
    if (pending.status === 'countdown') {
      setRecovery({ ...pending, busy: true, error: undefined });
      try {
        await latest.current.api.cancelIncident(pending.incidentId);
        finishRecovery('Alerte annulée. Bonne route.');
      } catch (error) {
        setRecovery({ ...pending, busy: false, status: 'alert_sent', error: message(error) });
      }
      return;
    }
    finishRecovery(pending.status === 'alert_sent'
      ? 'Vos contacts ont été prévenus avant l’arrêt du téléphone : pensez à les rassurer.'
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
    cancelAutoCall: () => cancelAutoCall(),
    recovery, checkRecovery, recoveryOk, recoveryClaim,
    dismissRecovery: () => finishRecovery(''),
    /** Relance les envois en attente (au démarrage d'un trajet, par exemple). */
    retryUploads: () => runUploadQueue(latest.current.api.resolveUploadTarget, false, clip => latest.current.api.clipUploaded?.(clip)).catch(() => {}),
  };
}
