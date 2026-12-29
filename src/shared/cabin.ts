import { isUnresponsive } from './observations.ts';
import type { Observation } from './types.ts';

/** Un visage vu par ML Kit sur une image de la caméra avant (coordonnées en pixels). */
export type CabinFace = {
  x: number;
  y: number;
  size: number;
  /** Probabilité (0 à 1) que l'œil soit ouvert ; absente si ML Kit ne sait pas. */
  leftEye?: number | null;
  rightEye?: number | null;
  /** Rotation de la tête, en degrés. */
  yaw?: number | null;
  roll?: number | null;
};

export type CabinFrames = { width: number; frames: CabinFace[][] };

/** Les deux yeux sous ce seuil : fermés. Un œil au-dessus de OPEN : ouvert. */
export const EYES_CLOSED_BELOW = 0.3;
export const EYES_OPEN_ABOVE = 0.5;
/** Part des images où les yeux sont fermés pour conclure « yeux fermés ». */
export const CLOSED_SHARE = 0.6;
/** Déplacement du visage (part de la largeur de l'image) ou rotation (degrés) qui compte comme un mouvement. */
export const MOVE_SHARE = 0.06;
export const TURN_DEGREES = 12;

type EyeState = 'open' | 'closed' | 'unknown';

export function eyeState(face: CabinFace): EyeState {
  const eyes = [face.leftEye, face.rightEye].filter((value): value is number => typeof value === 'number');
  if (!eyes.length) return 'unknown';
  if (eyes.some(value => value >= EYES_OPEN_ABOVE)) return 'open';
  if (eyes.every(value => value < EYES_CLOSED_BELOW)) return 'closed';
  return 'unknown';
}

/** Le visage principal : le plus grand, donc le plus proche de la caméra (en général le conducteur). */
function mainFace(faces: CabinFace[]) {
  return faces.reduce<CabinFace | undefined>((best, face) => (!best || face.size > best.size ? face : best), undefined);
}

/**
 * Résume quelques images de l'habitacle en observation :
 * yeux fermés sur la plupart des images ET aucun mouvement = occupant sans réaction.
 * Sans visage visible, rien n'est conclu (l'IA ne peut qu'accélérer l'alerte, RG01).
 */
export function summarizeCabin({ width, frames }: CabinFrames, observedAt = Date.now()): Observation {
  const occupants = Math.max(0, ...frames.map(faces => faces.length));
  const tracked = frames.map(mainFace).filter((face): face is CabinFace => !!face);
  if (tracked.length < 2) {
    return { occupants, unresponsive: false, observedAt };
  }

  const states = tracked.map(eyeState).filter(state => state !== 'unknown');
  const closed = states.filter(state => state === 'closed').length;
  const eyesOpen = states.length ? closed / states.length < CLOSED_SHARE : undefined;

  let moving = false;
  for (let index = 1; index < tracked.length; index++) {
    const before = tracked[index - 1];
    const after = tracked[index];
    const shift = Math.hypot(after.x - before.x, after.y - before.y);
    const turned = [
      [before.yaw, after.yaw],
      [before.roll, after.roll],
    ].some(([a, b]) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) >= TURN_DEGREES);
    const blinked = new Set([eyeState(before), eyeState(after)]).size === 2
      && eyeState(before) !== 'unknown' && eyeState(after) !== 'unknown';
    if (shift >= MOVE_SHARE * width || turned || blinked) moving = true;
  }
  // Le nombre de visages change : quelqu'un bouge dans l'habitacle.
  if (new Set(frames.map(faces => faces.length)).size > 1) moving = true;

  return { occupants, eyesOpen, moving, unresponsive: isUnresponsive(eyesOpen, moving), observedAt };
}
