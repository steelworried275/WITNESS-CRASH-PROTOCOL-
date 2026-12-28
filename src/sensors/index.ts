import { AppState } from 'react-native';
import { DeviceMotion } from 'expo-sensors';
import * as Location from 'expo-location';
import { detection } from '../shared/detection';
import { accelerationToG, positionToSpeedSample } from './samples.ts';
import { startSensorSession } from './session.ts';

// 20 ms correspondent à environ 50 mesures de mouvement par seconde.
export const MOTION_INTERVAL_MS = 20;
// Demander un point GPS par seconde, même lorsque la voiture est arrêtée.
export const GPS_INTERVAL_MS = 1_000;

/** À appeler une fois au montage de l'application ; l'arrêt est synchrone et idempotent. */
export function startSensors(): () => void {
  return startSensorSession({
    isActive: () => AppState.currentState === 'active',
    onActiveChange: listener => AppState.addEventListener('change', state => listener(state === 'active')),
    requestLocationPermission: async () => (await Location.requestForegroundPermissionsAsync()).granted,
    motionAvailable: () => DeviceMotion.isAvailableAsync(),
    watchMotion(listener) {
      DeviceMotion.setUpdateInterval(MOTION_INTERVAL_MS);
      return DeviceMotion.addListener(measurement => {
        const linearG = accelerationToG(measurement.acceleration, measurement.accelerationIncludingGravity);
        // Les horloges natives des capteurs sont relatives au démarrage ; les contrats utilisent Unix ms.
        if (linearG !== null) listener({ at: Date.now(), linearG });
      });
    },
    watchSpeed: (listener, onError) => Location.watchPositionAsync({
      accuracy: Location.Accuracy.High,
      timeInterval: GPS_INTERVAL_MS,
      distanceInterval: 0,
    }, reading => {
      const sample = positionToSpeedSample(reading, Date.now());
      if (sample) listener(sample);
    }, onError),
    watchSound: listener => {
      const off = detection.sound.on(listener);
      return { remove: off };
    },
    emitSpeed: sample => detection.speed.emit(sample),
    emitCollision: event => detection.collision.emit(event),
    warn: message => console.warn(`[Witness · capteurs] ${message}`),
  });
}
