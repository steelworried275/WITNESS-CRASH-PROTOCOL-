import { requireOptionalNativeModule } from 'expo';
import { Linking, PermissionsAndroid } from 'react-native';
import type { CallAttempt, SmsAttempt } from './logic/emergency';

type EmergencyNative = {
  canSendSms(): boolean;
  canCall(): boolean;
  sendSms(number: string, text: string): Promise<SmsAttempt>;
  placeCall(number: string, allowDialer: boolean): CallAttempt;
  setIncidentScreen(active: boolean): void;
};

/** Module natif Android (modules/witness-emergency) ; absent dans Expo Go ou les tests. */
const native = requireOptionalNativeModule<EmergencyNative>('WitnessEmergency');
let permissionsRequest: Promise<void> | undefined;

export function canCall() {
  try { return native?.canCall() ?? false; } catch { return false; }
}

export async function requestEmergencyPermissions() {
  if (!native) return;
  permissionsRequest ??= PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.SEND_SMS,
    PermissionsAndroid.PERMISSIONS.CALL_PHONE,
  ]).then(() => {}, () => {}).finally(() => { permissionsRequest = undefined; });
  return permissionsRequest;
}

export function canSendSms() {
  try { return native?.canSendSms() ?? false; } catch { return false; }
}

export async function sendSms(number: string, text: string) {
  if (!native) throw new Error('Envoi de SMS indisponible sur cette version.');
  return native.sendSms(number, text);
}

/** Appel direct sur haut-parleur si possible ; sinon le clavier téléphonique s'ouvre avec le numéro. */
export async function call(number: string, allowDialer: boolean): Promise<CallAttempt> {
  try {
    if (native) return native.placeCall(number, allowDialer);
    if (allowDialer) {
      await Linking.openURL(`tel:${number}`);
      return 'dialer';
    }
  } catch {
    // Le résultat est affiché dans l'écran d'alerte.
  }
  return 'failed';
}

export function setIncidentScreen(active: boolean) {
  try {
    native?.setIncidentScreen(active);
  } catch {
    // Sans module natif : l'écran d'incident reste affiché normalement.
  }
}
