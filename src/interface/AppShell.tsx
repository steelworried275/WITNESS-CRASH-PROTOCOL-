import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, StatusBar, View } from 'react-native';
import type { Dashcam } from '../video';
import VideoScreen from '../video/VideoScreen';
import type { IncidentApi } from '../shared/incidentApi';
import { MockIncidentApi } from '../shared/mocks/mockIncidentApi';
import { createMockObservations, type ObservationScenario } from '../shared/mocks/mockObservations';
import type { DriverProfile } from '../shared/types';
import { emptyProfile } from './logic/profile';
import { loadProfile, saveProfile } from './profileStore';
import IncidentOverlay from './screens/IncidentOverlay';
import ProfileScreen from './screens/ProfileScreen';
import TripScreen from './screens/TripScreen';
import { startSensors } from '../sensors';
import { useIncidentFlow } from './useIncidentFlow';
import { Button, colors, styles } from './ui';

type Route = 'trip' | 'profile' | 'camera-tools';

/**
 * Application Witness (partie 3, interface mobile).
 * Remplacer `MockIncidentApi` par l'implémentation Supabase du membre 4 quand elle est prête.
 */
export default function AppShell({ api: providedApi }: { api?: IncidentApi }) {
  const mock = useMemo(() => new MockIncidentApi(), []);
  const api = providedApi ?? mock;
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
  const dashcam = useRef<Dashcam>(null);

  useEffect(() => {
    void loadProfile().then(({ profile: stored, saved }) => {
      setProfile(stored);
      setFirstLaunch(!saved);
      if (!saved) setRoute('profile');
      setLoaded(true);
    });
  }, []);

  const flow = useIncidentFlow({ api, observations, profile, dashcam, tripActive });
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
    setProfile(next);
    setFirstLaunch(false);
    setRoute('trip');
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
        />
      )}
      <IncidentOverlay
        state={flow.state}
        remaining={flow.remaining}
        profile={profile}
        actions={{
          cancel: () => void flow.cancel(),
          declareClaim: towTruck => void flow.declareClaim(towTruck),
          dismiss: () => void flow.dismiss(),
          callEmergency: flow.callEmergency,
          closeAlert: flow.closeAlert,
        }}
      />
    </View>
  );
}
