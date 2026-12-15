import { useEffect, useRef, useState, type RefObject } from 'react';
import { Alert, AppState, Linking, PermissionsAndroid, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { DashcamPreview, type Dashcam, type VideoStatus } from '../../video';
import { detection } from '../../shared/detection';
import type { ObservationScenario } from '../../shared/mocks/mockObservations';
import type { DriverProfile, Severity } from '../../shared/types';
import { nextAutoTrip, type AutoTripState } from '../logic/trip';
import { Button, Card, Toggle, colors, styles } from '../ui';

const cameraPermission = PermissionsAndroid.PERMISSIONS.CAMERA;
const initialStatus: VideoStatus = { phase: 'idle', milliseconds: 0, message: '' };

function KeepScreenAwake() {
  useKeepAwake('witness-trip');
  return null;
}

export type DemoControls = {
  scenario: ObservationScenario;
  setScenario: (scenario: ObservationScenario) => void;
  offline: boolean;
  setOffline: (offline: boolean) => void;
};

export default function TripScreen({ profile, dashcam, tripActive, setTripActive, notice, onProfile, demo }: {
  profile: DriverProfile;
  dashcam: RefObject<Dashcam | null>;
  tripActive: boolean;
  setTripActive: (active: boolean) => void;
  notice: string;
  onProfile: () => void;
  demo: DemoControls;
}) {
  const [allowed, setAllowed] = useState(false);
  const [status, setStatus] = useState(initialStatus);
  const [speed, setSpeed] = useState<number>();
  const [cameraNotice, setCameraNotice] = useState('');
  const [demoSpeed, setDemoSpeed] = useState<number>();
  const auto = useRef<AutoTripState>({});
  const tripRef = useRef(tripActive);
  tripRef.current = tripActive;

  useEffect(() => {
    void PermissionsAndroid.check(cameraPermission).then(setAllowed).catch(() => setAllowed(false));
  }, []);

  // Démarre ou arrête l'enregistrement du membre 1 avec le trajet.
  useEffect(() => {
    const camera = dashcam.current;
    if (!allowed || !camera) return;
    setCameraNotice('');
    if (!tripActive) {
      camera.stop().catch(() => {});
      return;
    }
    // La vue native peut mettre un instant à s'initialiser : quelques essais espacés.
    let cancelled = false;
    let attempt = 0;
    const tryStart = () => {
      dashcam.current?.startRear().catch(error => {
        if (cancelled) return;
        if (++attempt < 6) setTimeout(tryStart, 500);
        else setCameraNotice(error instanceof Error ? error.message : String(error));
      });
    };
    tryStart();
    return () => { cancelled = true; };
  }, [tripActive, allowed, dashcam]);

  // Android coupe la caméra hors du premier plan : on la relance au retour pendant un trajet.
  useEffect(() => {
    const events = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void PermissionsAndroid.check(cameraPermission).then(setAllowed).catch(() => setAllowed(false));
        if (tripRef.current) dashcam.current?.startRear().catch(() => {});
      } else {
        dashcam.current?.stop().catch(() => {});
      }
    });
    return () => events.remove();
  }, [dashcam]);

  // Vitesse du membre 2, et trajets automatiques si l'option est activée.
  useEffect(() => detection.speed.on(sample => {
    setSpeed(sample.speedKmh);
    if (!profile.autoTrip) return;
    const step = nextAutoTrip(auto.current, sample.speedKmh, sample.at, tripRef.current);
    auto.current = step.state;
    if (step.action === 'start') void startTrip();
    if (step.action === 'end') setTripActive(false);
  }), [profile.autoTrip]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mode démonstration : vitesse simulée envoyée chaque seconde, comme le ferait le GPS.
  useEffect(() => {
    if (demoSpeed === undefined) return;
    const emit = () => detection.speed.emit({ speedKmh: demoSpeed, at: Date.now() });
    emit();
    const timer = setInterval(emit, 1_000);
    return () => clearInterval(timer);
  }, [demoSpeed]);

  async function startTrip() {
    if (!allowed) {
      const result = await PermissionsAndroid.request(cameraPermission);
      const granted = result === PermissionsAndroid.RESULTS.GRANTED;
      setAllowed(granted);
      if (!granted) {
        if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          Alert.alert('Autorisation caméra', 'Autorisez la caméra dans les paramètres de Witness.', [
            { text: 'Fermer', style: 'cancel' },
            { text: 'Paramètres', onPress: () => void Linking.openSettings() },
          ]);
        }
        return;
      }
    }
    setTripActive(true);
  }

  function simulate(severity: Severity) {
    detection.collision.emit({ severity, detectedAt: Date.now(), simulated: true, speedBeforeKmh: speed });
  }

  const buffered = Math.min(Math.floor(status.milliseconds / 1000), 60);
  const recording = status.phase === 'rear' || status.phase === 'front';

  return (
    <View style={styles.screen}>
      {tripActive && <KeepScreenAwake />}
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.row, { alignItems: 'flex-start' }]}>
          <View style={styles.header}>
            <Text style={styles.brand}>Witness</Text>
            <Text style={styles.subtitle}>{profile.fullName ? `Bonjour ${profile.fullName.split(' ')[0]}` : 'Bonjour'}</Text>
          </View>
          <Button label="Profil" onPress={onProfile} />
        </View>

        <Card>
          <View style={styles.row}>
            <View style={[styles.badge, tripActive && { backgroundColor: colors.accent }]}>
              <Text style={[styles.badgeText, tripActive && { color: colors.black }]}>
                {tripActive ? 'Trajet en cours · protégé' : 'Aucun trajet'}
              </Text>
            </View>
            <Text style={styles.body}>{speed === undefined ? '— km/h' : `${Math.round(speed)} km/h`}</Text>
          </View>

          <View style={local.preview}>
            {allowed && (
              <DashcamPreview
                ref={dashcam}
                style={StyleSheet.absoluteFill}
                onStatus={event => setStatus(event.nativeEvent)}
              />
            )}
            {!recording && (
              <View pointerEvents="none" style={local.placeholder}>
                <Text style={styles.hint}>
                  {!allowed ? 'Autorisation caméra requise' : tripActive ? 'Ouverture de la caméra…' : 'Caméra arrêtée'}
                </Text>
              </View>
            )}
          </View>
          {tripActive && <Text style={styles.hint}>Vidéo gardée en mémoire : {buffered} / 60 s</Text>}
          {!!(cameraNotice || status.message) && <Text style={styles.notice}>{cameraNotice || status.message}</Text>}

          {tripActive
            ? <Button label="Terminer le trajet" onPress={() => setTripActive(false)} big />
            : <Button label="Démarrer un trajet" kind="primary" onPress={() => void startTrip()} big />}
          <Text style={styles.hint}>
            Gardez Witness ouvert pendant la conduite : Android arrête la caméra quand l’application passe en arrière-plan.
          </Text>
        </Card>

        {!!notice && (
          <Card>
            <Text accessibilityLiveRegion="polite" style={styles.text}>{notice}</Text>
          </Card>
        )}

        <Card>
          <Text style={styles.heading}>Mode démonstration</Text>
          <Text style={styles.hint}>
            Simule les événements des capteurs, exactement comme la partie Capteurs les enverra.
          </Text>
          <View style={styles.actions}>
            <Button label="Accident mineur" disabled={!tripActive} onPress={() => simulate('minor')} />
            <Button label="Accident grave" disabled={!tripActive} onPress={() => simulate('severe')} />
          </View>
          <View style={styles.actions}>
            <Button label="Rouler à 50 km/h" onPress={() => setDemoSpeed(50)} />
            <Button label="S’arrêter" onPress={() => setDemoSpeed(0)} />
            {demoSpeed !== undefined && <Button label="Couper le GPS simulé" onPress={() => setDemoSpeed(undefined)} />}
          </View>
          <Toggle
            label="Occupant sans réaction"
            hint="L’IA simulée signale un occupant immobile, yeux fermés : le compte à rebours se raccourcit."
            value={demo.scenario === 'unresponsive'}
            onChange={value => demo.setScenario(value ? 'unresponsive' : 'responsive')}
          />
          <Toggle
            label="Serveur injoignable"
            hint="Teste le compte à rebours hors connexion."
            value={demo.offline}
            onChange={demo.setOffline}
          />
        </Card>
      </ScrollView>
    </View>
  );
}

const local = StyleSheet.create({
  preview: { aspectRatio: 1.55, backgroundColor: '#090F13', borderRadius: 14, overflow: 'hidden' },
  placeholder: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center' },
});
