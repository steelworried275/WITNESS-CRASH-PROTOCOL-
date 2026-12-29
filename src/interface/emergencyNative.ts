import { requireOptionalNativeModule } from 'expo';
import { Linking, PermissionsAndroid } from 'react-native';

type EmergencyNative = {
  canSendSms(): boolean;
  canCall(): boolean;
  sendSms(number: string, text: string): Promise<void>;
  placeCall(number: string): boolean;
  setIncidentScreen(active: boolean): void;
};

/** Module natif Android (modules/witness-emergency) ; absent dans Expo Go ou les tests. */
const native = requireOptionalNativeModule<EmergencyNative>('WitnessEmergency');

/** Demande une fois les autorisations SMS et appel ; refusées = alerte par le serveur seulement. */
export function canCall() {
  return !!native && native.canCall();
}

export async function requestEmergencyPermissions() {
  if (!native) return;
  try {
    await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.SEND_SMS,
      PermissionsAndroid.PERMISSIONS.CALL_PHONE,
    ]);
  } catch {
    // L'alerte par le serveur reste active.
  }
}

export function canSendSms() {
  return !!native && native.canSendSms();
}

export async function sendSms(number: string, text: string) {
  if (!native) throw new Error('Envoi de SMS indisponible sur cette version.');
  await native.sendSms(number, text);
}

/** Appel direct sur haut-parleur si possible ; sinon le clavier téléphonique s'ouvre avec le numéro. */
export function call(number: string) {
  if (native?.placeCall(number)) return;
  void Linking.openURL(`tel:${number}`).catch(() => {});
}

export function setIncidentScreen(active: boolean) {
  try {
    native?.setIncidentScreen(active);
  } catch {
    // Sans module natif : l'écran d'incident reste affiché normalement.
  }
}
