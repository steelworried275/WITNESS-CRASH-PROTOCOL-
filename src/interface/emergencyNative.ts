import { requireOptionalNativeModule } from 'expo';
import { Linking, PermissionsAndroid } from 'react-native';
import { SMS_RETRY_DELAYS_MS, type SmsStatus } from './logic/emergency';

type DeliveryEvent = { id: string; status: 'delivered' | 'failed' };

type EmergencyNative = {
  canSendSms(): boolean;
  canCall(): boolean;
  sendSms(number: string, text: string, id: string): Promise<void>;
  placeCall(number: string): boolean;
  setIncidentScreen(active: boolean): void;
  speakDuringCall(text: string, delayMs: number, repeatMs: number, times: number): void;
  stopSpeaking(): void;
  addListener(event: 'onSmsDelivery', listener: (event: DeliveryEvent) => void): { remove(): void };
};

/** Module natif Android (modules/witness-emergency) ; absent dans Expo Go ou les tests. */
const native = requireOptionalNativeModule<EmergencyNative>('WitnessEmergency');

/** Demande une fois les autorisations SMS et appel ; refusées = alerte par le serveur seulement. */
export async function requestEmergencyPermissions() {
  if (!native) return false;
  try {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.SEND_SMS,
      PermissionsAndroid.PERMISSIONS.CALL_PHONE,
    ]);
    return result[PermissionsAndroid.PERMISSIONS.SEND_SMS] === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

export function canSendSms() {
  return !!native && native.canSendSms();
}

export function canCall() {
  return !!native && native.canCall();
}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

/** Un SMS est réessayé seulement si le téléphone n'avait pas de réseau. */
export function shouldRetrySms(error: unknown) {
  return (error as { code?: string } | null)?.code === 'ERR_SMS_NO_SERVICE';
}

/**
 * Envoie un SMS à chaque numéro, en réessayant automatiquement (pas de réseau, mode avion…),
 * puis suit l'accusé de réception. `onStatus` reçoit l'état de chaque numéro au fil de l'eau.
 */
export async function sendSmsReliably(
  numbers: string[],
  text: string,
  onStatus: (number: string, status: SmsStatus) => void,
  isCancelled: () => boolean = () => false,
) {
  if (!native) {
    numbers.forEach(number => onStatus(number, 'failed'));
    return;
  }
  const engine = native;
  await Promise.all(numbers.map(async (number, index) => {
    const id = `${Date.now()}-${index}-${Math.random().toString(36).slice(2)}`;
    const subscription = engine.addListener('onSmsDelivery', event => {
      if (event.id !== id) return;
      subscription.remove();
      onStatus(number, event.status === 'delivered' ? 'delivered' : 'undelivered');
    });
    for (let attempt = 0; attempt < SMS_RETRY_DELAYS_MS.length; attempt++) {
      if (isCancelled()) break;
      await wait(SMS_RETRY_DELAYS_MS[attempt]);
      if (isCancelled()) break;
      onStatus(number, attempt === 0 ? 'sending' : 'retrying');
      try {
        await engine.sendSms(number, text, id);
        onStatus(number, 'sent');
        return;
      } catch (error) {
        // Réessayer seulement sans réseau ; un refus de l'opérateur (crédit épuisé…) est définitif.
        if (!shouldRetrySms(error)) break;
      }
    }
    subscription.remove();
    onStatus(number, 'failed');
  }));
}

/** Appel direct sur haut-parleur si possible ; sinon le clavier téléphonique s'ouvre avec le numéro. */
export function call(number: string) {
  if (native?.placeCall(number)) return true;
  void Linking.openURL(`tel:${number}`).catch(() => {});
  return false;
}

/** Message vocal répété pendant l'appel automatique (sur le haut-parleur). */
export function speakDuringCall(text: string) {
  try {
    native?.speakDuringCall(text, 7_000, 15_000, 4);
  } catch {
    // Sans synthèse vocale : l'appel continue normalement.
  }
}

export function stopSpeaking() {
  try {
    native?.stopSpeaking();
  } catch {
    // Rien à arrêter.
  }
}

export function setIncidentScreen(active: boolean) {
  try {
    native?.setIncidentScreen(active);
  } catch {
    // Sans module natif : l'écran d'incident reste affiché normalement.
  }
}
