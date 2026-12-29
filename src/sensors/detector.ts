import type { CollisionEvent, SpeedSample } from '../shared/types.ts';

// Seuil de choc modéré, en g d'accélération SANS gravité ; à étalonner sur téléphone.
export const MINOR_PEAK_G = 2;
// Pic nécessaire à un accident grave, en g sans gravité ; à étalonner également.
export const SEVERE_PEAK_G = 4;
// Un pic isolé ne suffit pas : au moins 60 ms consécutives au-dessus de 2 g.
export const MIN_SHOCK_DURATION_MS = 60;
// Sans ralentissement net, le cas à basse vitesse exige un choc plus long (120 ms).
export const LOW_SPEED_SHOCK_DURATION_MS = 120;
// Au-delà de 60 ms entre mesures, on ne suppose pas que le choc s'est poursuivi.
export const MAX_MOTION_GAP_MS = 60;
// Le GPS doit dater de moins de 1,5 s avant le début du choc.
export const MAX_SPEED_AGE_MS = 1_500;
// Fenêtre de confirmation GPS après le début du choc ; aucun arrêt plus tardif ne compte.
export const CONFIRMATION_WINDOW_MS = 3_000;
// Vitesse minimale avant un accident grave.
export const SEVERE_SPEED_BEFORE_KMH = 30;
// Un arrêt brutal signifie une vitesse strictement inférieure à 5 km/h.
export const STOP_SPEED_KMH = 5;
// En dessous de 3 km/h, les manipulations du téléphone à l'arrêt sont ignorées.
export const MIN_MOVING_SPEED_KMH = 3;
// Limite du cas particulier d'un choc modéré à basse vitesse.
export const LOW_SPEED_MAX_KMH = 20;
// Le ralentissement d'un accident mineur doit dépasser le bruit GPS : 5 km/h ET 25 %.
export const MIN_SLOWDOWN_KMH = 5;
export const MIN_SLOWDOWN_RATIO = 0.25;
// Une fois un événement confirmé, bloquer toute nouvelle détection pendant 30 s.
export const COOLDOWN_MS = 30_000;
// Choc très violent en roulant alors que le GPS ne répond plus (téléphone projeté, antenne perdue) :
// on le traite comme grave sans attendre la confirmation GPS. Le compte à rebours permet d'annuler,
// alors qu'un accident grave manqué ne se rattrape pas. À étalonner sur téléphone.
export const SEVERE_WITHOUT_GPS_PEAK_G = 6;
// Choc reçu à l'arrêt (par exemple percuté à un feu rouge) : signalé comme mineur, ce qui demande
// toujours la confirmation du conducteur. Plus exigeant qu'en roulant pour écarter un téléphone qui tombe.
export const STOPPED_IMPACT_PEAK_G = 3;
export const STOPPED_IMPACT_DURATION_MS = 100;
// F04 / F05 : le bruit est le troisième signal. Un bruit très fort autour du choc (niveau du micro
// en dBFS, 0 = saturation) confirme un accident grave dès 3 g au lieu de 4 g, avec le même arrêt
// brutal. Le bruit ne fait que renforcer une détection : son absence ne l'annule jamais (micro
// refusé, téléphone dans un sac). Aucun son n'est enregistré : seul ce niveau est mesuré (RG09).
export const LOUD_CRASH_DB = -10;
export const LOUD_SEVERE_PEAK_G = 3;
// Fenêtre de recherche du bruit autour du début du choc.
export const SOUND_BEFORE_MS = 1_000;
export const SOUND_AFTER_MS = 2_000;

export type MotionSample = { at: number; linearG: number };

type Candidate = {
  at: number;
  lastHighAt: number;
  peakG: number;
  complete: boolean;
  before: SpeedSample;
  after?: SpeedSample;
  speedLost?: boolean;
};

/** État local uniquement : ni horloge, ni capteur, ni import React Native. */
export type SoundSample = { at: number; levelDb: number };

export function createCollisionDetector() {
  let speeds: SpeedSample[] = [];
  let sounds: SoundSample[] = [];
  let candidate: Candidate | undefined;
  let lastMotionAt = -Infinity;
  let lastSpeedAt = -Infinity;
  let cooldownUntil = -Infinity;

  function confirm(at: number): CollisionEvent | null {
    if (!candidate || at < candidate.at + CONFIRMATION_WINDOW_MS) return null;
    const shock = candidate;
    candidate = undefined;
    const duration = shock.lastHighAt - shock.at;
    if (!shock.complete || duration < MIN_SHOCK_DURATION_MS) return null;

    const speedBeforeKmh = shock.before.speedKmh;
    const heard = sounds.filter(sound => sound.at >= shock.at - SOUND_BEFORE_MS && sound.at <= shock.at + SOUND_AFTER_MS);
    const soundLevelDb = heard.length ? Math.max(...heard.map(sound => sound.levelDb)) : undefined;
    const loud = soundLevelDb !== undefined && soundLevelDb >= LOUD_CRASH_DB;
    const event = (severity: CollisionEvent['severity']): CollisionEvent => {
      cooldownUntil = at + COOLDOWN_MS;
      return {
        severity,
        detectedAt: shock.at,
        peakG: shock.peakG,
        speedBeforeKmh,
        location: shock.after?.location ?? shock.before.location,
        ...(soundLevelDb === undefined ? {} : { soundLevelDb }),
      };
    };

    // Véhicule à l'arrêt : seul un choc fort et prolongé compte, et seulement comme mineur.
    if (speedBeforeKmh < MIN_MOVING_SPEED_KMH) {
      return shock.peakG >= STOPPED_IMPACT_PEAK_G && duration >= STOPPED_IMPACT_DURATION_MS
        ? event('minor')
        : null;
    }
    // GPS perdu après le choc : seul un choc très violent à vitesse de route est retenu.
    if (!shock.after) {
      return shock.peakG >= SEVERE_WITHOUT_GPS_PEAK_G && speedBeforeKmh >= SEVERE_SPEED_BEFORE_KMH
        ? event('severe')
        : null;
    }

    const speedAfterKmh = shock.after.speedKmh;
    const slowdown = speedBeforeKmh - speedAfterKmh;
    const severe = (shock.peakG >= SEVERE_PEAK_G || (loud && shock.peakG >= LOUD_SEVERE_PEAK_G))
      && speedBeforeKmh >= SEVERE_SPEED_BEFORE_KMH
      && speedAfterKmh < STOP_SPEED_KMH;
    const slowing = slowdown >= MIN_SLOWDOWN_KMH
      && slowdown / speedBeforeKmh >= MIN_SLOWDOWN_RATIO;
    const lowSpeed = speedBeforeKmh <= LOW_SPEED_MAX_KMH
      && speedAfterKmh <= LOW_SPEED_MAX_KMH
      && shock.peakG < SEVERE_PEAK_G
      && duration >= LOW_SPEED_SHOCK_DURATION_MS;
    if (!severe && !slowing && !lowSpeed) return null;
    return event(severe ? 'severe' : 'minor');
  }

  return {
    addMotion(sample: MotionSample): CollisionEvent | null {
      const { at, linearG } = sample;
      if (!Number.isFinite(at) || !Number.isFinite(linearG) || linearG < 0 || at <= lastMotionAt) return null;
      lastMotionAt = at;
      const event = confirm(at);
      if (at < cooldownUntil) return event;

      if (candidate) {
        if (!candidate.complete) {
          if (linearG >= MINOR_PEAK_G && at - candidate.lastHighAt <= MAX_MOTION_GAP_MS) {
            candidate.lastHighAt = at;
            candidate.peakG = Math.max(candidate.peakG, linearG);
          } else {
            candidate.complete = true;
            if (candidate.lastHighAt - candidate.at < MIN_SHOCK_DURATION_MS) candidate = undefined;
          }
        }
        return event;
      }

      if (linearG < MINOR_PEAK_G) return event;
      // Strictement avant le choc : un point GPS reçu au même instant peut déjà mesurer l'arrêt.
      let before: SpeedSample | undefined;
      for (const speed of speeds) {
        if (speed.at < at && at - speed.at <= MAX_SPEED_AGE_MS) before = speed;
      }
      // Sans vitesse récente, impossible de juger : on n'invente rien. À l'arrêt, le choc reste candidat.
      if (!before) return event;
      candidate = { at, lastHighAt: at, peakG: linearG, complete: false, before };
      return event;
    },

    addSpeed(sample: SpeedSample): CollisionEvent | null {
      if (!Number.isFinite(sample.at) || !Number.isFinite(sample.speedKmh)
        || sample.speedKmh < 0 || sample.at <= lastSpeedAt) return null;
      lastSpeedAt = sample.at;
      speeds = speeds.filter(speed => sample.at - speed.at <= MAX_SPEED_AGE_MS);
      speeds.push(sample);
      if (candidate && !candidate.speedLost && sample.at > candidate.at && sample.at <= candidate.at + CONFIRMATION_WINDOW_MS) {
        if (!candidate.after || sample.speedKmh < candidate.after.speedKmh) candidate.after = sample;
      }
      return confirm(sample.at);
    },

    /** Niveau sonore du micro (F04), environ 4 fois par seconde pendant un trajet. */
    addSound(sample: SoundSample): CollisionEvent | null {
      if (!Number.isFinite(sample.at) || !Number.isFinite(sample.levelDb)) return null;
      sounds = sounds.filter(sound => sample.at - sound.at <= CONFIRMATION_WINDOW_MS + SOUND_BEFORE_MS);
      sounds.push(sample);
      return null;
    },

    /** Perd la vitesse pour les chocs suivants. Un choc déjà mesuré peut encore aboutir. */
    invalidateSpeed() {
      speeds = [];
      if (candidate) candidate.speedLost = true;
    },

    /** Une interruption invalide les preuves en cours, mais conserve le délai anti-doublon. */
    reset() {
      speeds = [];
      sounds = [];
      candidate = undefined;
      lastMotionAt = -Infinity;
      lastSpeedAt = -Infinity;
    },
  };
}
