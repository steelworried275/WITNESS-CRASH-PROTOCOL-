import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, StatusBar, View } from 'react-native';
import * as Battery from 'expo-battery';
import { newIncidentId, type Dashcam } from '../video';
import { createLiveApi } from '../backend';
import { detection } from '../shared/detection';
import VideoScreen from '../video/VideoScreen';
import type { IncidentApi } from '../shared/incidentApi';
import { MockIncidentApi } from '../shared/mocks/mockIncidentApi';
import { createMockObservations, type ObservationScenario } from '../shared/mocks/mockObservations';
import type { DriverProfile, SpeedSample } from '../shared/types';
import { emptyProfile } from './logic/profile';
import { loadProfile, saveProfile } from './profileStore';
import IncidentOverlay from './screens/IncidentOverlay';
import RecoveryPrompt from './screens/RecoveryPrompt';
import ProfileScreen from './screens/ProfileScreen';
import TripScreen from './screens/TripScreen';
import { startSensors } from '../sensors';
import { useIncidentFlow } from './useIncidentFlow';
import { requestEmergencyPermissions } from './emergencyNative';
import { Button, colors, styles } from './ui';

type Route = 'trip' | 'profile' | 'camera-tools';

/** F10 : un battement toutes les 30 s pendant un trajet. */
const HEARTBEAT_MS = 30_000;

/**
 * Application Witness.
 * Serveur Supabase réel quand il est configuré au build (voir README), sinon serveur fictif
 * de démonstration.
 */
export default function AppShell({ api: providedApi }: { api?: IncidentApi }) {
  const tripRef = useRef<string | undefined>(undefined);
  const mock = useMemo(() => new MockIncidentApi(), []);
  const live = useMemo(() => (providedApi ? null : createLiveApi(() => tripRef.current)), [providedApi]);
  const api: IncidentApi = providedApi ?? live ?? mock;
  const [scenario, setScenario] = useState<ObservationScenario>('responsive');
  const scenarioRef = useRef(scenario);
  scenarioRef.current = scenario;
  const observations = useMemo(() => createMockObservations(() => scenarioRef.current), []);
  const [offline, setOffline] = useState(false);
  useEffect(() => { mock.offline = offline; }, [mock, offline]);

  const [profile, setProfile] = useState<DriverProfile>(emptyProfile);
  const [loaded, setLoaded] = useState(false);
  const [firstLaunch, setFirstLaunch] = useState(false);
  const [route, setRoute] = useState<Route>('trip');
  const [tripActive, setTripActive] = useState(false);
  const [tripId, setTripId] = useState<string>();
  const dashcam = useRef<Dashcam>(null);
  const lastSpeed = useRef<SpeedSample | undefined>(undefined);
  const lastPosition = useRef<SpeedSample | undefined>(undefined);

  useEffect(() => {
    void loadProfile().then(({ profile: stored, saved }) => {
      setProfile(stored);
      setFirstLaunch(!saved);
      if (!saved) setRoute('profile');
      else api.saveProfile?.(stored).catch(() => {});
      setLoaded(true);
    });
  }, [api]);

  const flow = useIncidentFlow({ api, demoApi: mock, observations, profile, dashcam, tripActive, tripId });

  // F15 : une fois le profil chargé, proposer l'incident laissé en suspens par une extinction.
  useEffect(() => {
    if (loaded) void flow.checkRecovery();
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // F02 : chaque trajet reçoit un identifiant ; le serveur l'enregistre au début et à la fin.
  useEffect(() => {
    if (!tripActive) return;
    const id = newIncidentId();
    tripRef.current = id;
    setTripId(id);
    api.startTrip?.(id, Date.now()).catch(() => {});
    void flow.retryUploads();
    return () => {
      api.endTrip?.(id).catch(() => {});
      tripRef.current = undefined;
      setTripId(undefined);
    };
  }, [tripActive, api]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dernière vitesse et position connues, pour les battements.
  useEffect(() => detection.speed.on(sample => {
    lastSpeed.current = sample;
    if (sample.location) lastPosition.current = sample;
  }), []);

  // F10 : battement toutes les 30 s (position, vitesse, batterie) tant que le trajet dure.
  useEffect(() => {
    if (!tripId || !api.sendHeartbeat) return;
    const beat = async () => {
      const level = await Battery.getBatteryLevelAsync().catch(() => -1);
      const sample = lastSpeed.current;
      const fresh = sample && Date.now() - sample.at < 60_000 ? sample : undefined;
      await api.sendHeartbeat!({
        tripId,
        at: Date.now(),
        location: fresh?.location,
        speedKmh: fresh?.speedKmh,
        batteryPercent: level >= 0 ? level * 100 : undefined,
      });
    };
    void beat().catch(() => {});
    const timer = setInterval(() => void beat().catch(() => {}), HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [tripId, api]);
  useEffect(() => startSensors(), []);

  // Bouton retour d'Android : revient à l'écran de trajet au lieu de quitter l'application.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (route !== 'trip' && !firstLaunch) {
        setRoute('trip');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [route, firstLaunch]);

  function save(next: DriverProfile) {
    saveProfile(next);
    api.saveProfile?.(next).catch(() => {});
    setProfile(next);
    setFirstLaunch(false);
    setRoute('trip');
    void requestEmergencyPermissions();
  }

  function openCameraTools() {
    // Un seul aperçu caméra à la fois : on termine le trajet avant d'ouvrir l'écran de test.
    setTripActive(false);
    setRoute('camera-tools');
  }

  if (!loaded) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      {route === 'profile' && (
        <ProfileScreen
          initial={profile}
          firstLaunch={firstLaunch}
          onSave={save}
          onBack={() => setRoute('trip')}
          onOpenCameraTools={openCameraTools}
        />
      )}
      {route === 'camera-tools' && (
        <View style={styles.screen}>
          <VideoScreen />
          <View style={{ position: 'absolute', top: (StatusBar.currentHeight ?? 24) + 20, right: 20 }}>
            <Button label="Retour" onPress={() => setRoute('trip')} />
          </View>
        </View>
      )}
      {route === 'trip' && (
        <TripScreen
          profile={profile}
          dashcam={dashcam}
          tripActive={tripActive}
          setTripActive={setTripActive}
          notice={flow.notice}
          onProfile={() => setRoute('profile')}
          demo={{ scenario, setScenario, offline, setOffline }}
          liveServer={api.live === true}
          sosLocation={() => {
            const sample = lastPosition.current;
            return sample && Date.now() - sample.at < 60_000 ? sample.location : undefined;
          }}
          onLowBatteryHeartbeat={() => {
            const id = tripRef.current;
            if (!id || !api.sendHeartbeat) return;
            void Battery.getBatteryLevelAsync().then(level => api.sendHeartbeat!({
              tripId: id,
              at: Date.now(),
              location: lastSpeed.current?.location,
              speedKmh: lastSpeed.current?.speedKmh,
              batteryPercent: level >= 0 ? level * 100 : undefined,
            })).catch(() => {});
          }}
        />
      )}
      <IncidentOverlay
        state={flow.state}
        remaining={flow.remaining}
        now={flow.now}
        profile={profile}
        actions={{
          cancel: () => void flow.cancel(),
          declareClaim: towTruck => void flow.declareClaim(towTruck),
          dismiss: () => void flow.dismiss(),
          callEmergency: flow.callEmergency,
          closeAlert: flow.closeAlert,
          cancelAutoCall: flow.cancelAutoCall,
          retryPhoneSms: flow.retryPhoneSms,
        }}
      />
      <RecoveryPrompt
        recovery={flow.recovery}
        profile={profile}
        onOk={() => void flow.recoveryOk()}
        onClaim={towTruck => void flow.recoveryClaim(towTruck)}
        onCall={flow.callEmergency}
        onClose={flow.dismissRecovery}
      />
    </View>
  );
}
