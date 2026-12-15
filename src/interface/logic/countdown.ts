/** Compte à rebours utilisé hors connexion, quand le serveur ne répond pas. */
export const LOCAL_COUNTDOWN_MS = 30_000;

/** Écart entre l'horloge du serveur et celle du téléphone, mesuré à la réception d'une réponse. */
export function clockOffset(serverNow: number, receivedAt: number) {
  return serverNow - receivedAt;
}

/** Temps restant avant l'alerte, selon l'échéance du serveur. */
export function remainingMs(deadlineAt: number, offset: number, localNow: number) {
  return Math.max(0, deadlineAt - (localNow + offset));
}

export function displaySeconds(ms: number) {
  return Math.ceil(ms / 1000);
}

/** RG01 : une nouvelle échéance ne peut que rapprocher l'alerte, jamais l'éloigner. */
export function shortenOnly(current: number, proposed: number) {
  return Math.min(current, proposed);
}

/** Part du compte à rebours écoulée, entre 0 et 1, pour la barre de progression. */
export function elapsedRatio(remaining: number, total = LOCAL_COUNTDOWN_MS) {
  if (total <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - remaining / total));
}
