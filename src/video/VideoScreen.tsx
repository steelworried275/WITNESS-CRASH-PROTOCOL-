import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, AppState, Linking, Modal, PermissionsAndroid, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, View,
} from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
  DashcamPreview, listClips, newIncidentId, queueClip, runUploadQueue,
  type Clip, type Dashcam, type ResolveUploadTarget, type Severity, type VideoStatus,
} from './index';

const initialStatus: VideoStatus = { phase: 'idle', milliseconds: 0, message: '' };
const cameraPermission = PermissionsAndroid.PERMISSIONS.CAMERA;
const endpoint = process.env.EXPO_PUBLIC_WITNESS_TUS_URL?.trim();
const demoTarget: ResolveUploadTarget = async clip => endpoint ? {
  url: endpoint,
  destinationId: endpoint,
  metadata: { filename: `${clip.incidentId}-${clip.camera}.mp4`, filetype: 'video/mp4' },
} : null;

function Action({ label, onPress, disabled, primary }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action, primary && styles.primary, (disabled || pressed) && styles.dimmed,
      ]}
    >
      <Text style={[styles.actionText, primary && styles.primaryText]}>{label}</Text>
    </Pressable>
  );
}

function ClipPlayer({ clip, close }: { clip: Clip; close: () => void }) {
  const player = useVideoPlayer(clip.uri, video => video.play());
  return (
    <Modal visible onRequestClose={close} animationType="fade">
      <View style={styles.player}>
        <VideoView player={player} nativeControls style={styles.video} />
        <Action label="Fermer la vidéo" onPress={close} />
      </View>
    </Modal>
  );
}

function KeepScreenAwake() {
  useKeepAwake('witness-dashcam');
  return null;
}

function uploadLabel(clip: Clip) {
  switch (clip.upload?.status) {
    case 'sent': return 'Envoyé';
    case 'queued': return 'En attente d’envoi';
    case 'retry': return 'Nouvel essai prévu';
    default: return 'Sur le téléphone';
  }
}

export default function VideoScreen() {
  const camera = useRef<Dashcam>(null);
  const working = useRef(false);
  const [allowed, setAllowed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(initialStatus);
  const [clips, setClips] = useState<Clip[]>([]);
  const [playing, setPlaying] = useState<Clip>();
  const [notice, setNotice] = useState('');
  const rear = status.phase === 'rear';
  const front = status.phase === 'front' || status.phase === 'starting-front';
  const active = rear || front || status.phase === 'starting-rear';
  const seconds = Math.floor(status.milliseconds / 1000);
  const gauge = Math.min(status.milliseconds / (front ? 25_000 : 60_000), 1) * 100;

  const refresh = useCallback(async () => { setClips(await listClips()); }, []);
  const flush = useCallback(async (force = false) => {
    if (endpoint && AppState.currentState === 'active') await runUploadQueue(demoTarget, force);
    await refresh();
  }, [refresh]);
  useEffect(() => {
    const update = () => {
      void flush().catch(error => setNotice(String(error)));
    };
    update();
    const timer = setInterval(update, 4_000);
    const events = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void PermissionsAndroid.check(cameraPermission).then(setAllowed).catch(() => setAllowed(false));
        update();
      } else {
        void camera.current?.stop().catch(() => {});
      }
    });
    void PermissionsAndroid.check(cameraPermission).then(setAllowed).catch(() => setAllowed(false));
    return () => { clearInterval(timer); events.remove(); };
  }, [flush]);

  async function action(operation: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setNotice('');
    try {
      await operation();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  function getCamera() {
    if (!camera.current) throw new Error('L’aperçu de la caméra est en cours d’initialisation.');
    return camera.current;
  }

  function startOrStop() {
    if (front) {
      void camera.current?.stop().catch(error => setNotice(String(error)));
      return;
    }
    void action(async () => {
      if (!allowed) {
        const result = await PermissionsAndroid.request(cameraPermission);
        setAllowed(result === PermissionsAndroid.RESULTS.GRANTED);
        if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          Alert.alert('Autorisation caméra', 'Autorisez la caméra dans les paramètres de Witness.', [
            { text: 'Fermer', style: 'cancel' },
            { text: 'Paramètres', onPress: () => void Linking.openSettings() },
          ]);
        }
        return;
      }
      if (active) await getCamera().stop();
      else await getCamera().startRear();
    });
  }

  function simulate(severity: Severity) {
    void action(async () => {
      const incidentId = newIncidentId();
      await getCamera().preserveRear(incidentId);
      await refresh();
      setNotice('Le clip arrière est sauvegardé.');
      if (severity === 'severe') {
        Alert.alert('Filmer l’habitacle', 'Confirmez l’accord des occupants pour filmer 25 secondes sans son.', [
          { text: 'Garder le clip arrière', style: 'cancel' },
          {
            text: 'Accord confirmé',
            onPress: () => void action(async () => {
              await getCamera().captureFront(incidentId, severity, true);
              await refresh();
              setNotice('Le clip avant est sauvegardé.');
            }),
          },
        ]);
      }
    });
  }

  function approve(clip: Clip) {
    Alert.alert('Envoyer le clip', 'Autorisez le transfert de cette vidéo vers le stockage configuré.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Envoyer',
        onPress: () => void action(async () => {
          await queueClip(clip);
          await refresh();
          void flush().catch(error => setNotice(String(error)));
        }),
      },
    ]);
  }

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      {active && <KeepScreenAwake />}
      <ScrollView contentContainerStyle={styles.content} removeClippedSubviews={false}>
        <View style={styles.header}>
          <Text style={styles.brand}>Witness</Text>
          <Text style={styles.subtitle}>Caméra et vidéo</Text>
        </View>
        <View style={styles.card}>
          <View style={styles.preview}>
            {allowed && <DashcamPreview
              ref={camera}
              style={StyleSheet.absoluteFill}
              onStatus={event => setStatus(event.nativeEvent)}
            />}
            <View pointerEvents="none" style={[
              styles.previewOverlay, !rear && status.phase !== 'front' && styles.previewInactive,
            ]}>
              <View style={styles.cameraLabel}>
                <View style={[styles.dot, active && styles.dotActive]} />
                <Text style={styles.cameraText}>{front ? 'Caméra avant' : 'Caméra arrière'}</Text>
              </View>
              {!rear && status.phase !== 'front' && <Text style={styles.previewPlaceholder}>
                {active ? 'Ouverture de la caméra…' : allowed ? 'Caméra arrêtée' : 'Autorisation caméra requise'}
              </Text>}
            </View>
          </View>
          <View style={styles.cardBody}>
            <View style={styles.row}>
              <Text style={styles.body}>{front ? 'Capture avant' : 'Tampon vidéo'}</Text>
              <Text style={styles.counter}>{Math.min(seconds, front ? 25 : 60)} / {front ? 25 : 60} s</Text>
            </View>
            <View
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: front ? 25 : 60, now: Math.min(seconds, front ? 25 : 60) }}
              style={styles.track}
            >
              <View style={[styles.progress, { width: `${gauge}%` }]} />
            </View>
            <Action
              label={front ? 'Interrompre la capture avant' : active ? 'Arrêter l’enregistrement' :
                allowed ? 'Démarrer l’enregistrement' : 'Autoriser la caméra'}
              primary
              disabled={busy && !front}
              onPress={startOrStop}
            />
            <View style={styles.simulation}>
              <Text style={styles.hint}>Simuler un incident</Text>
              <View style={styles.actions}>
                <Action label="Mineur" disabled={!rear || seconds < 1 || busy} onPress={() => simulate('minor')} />
                <Action label="Grave" disabled={!rear || seconds < 1 || busy} onPress={() => simulate('severe')} />
              </View>
            </View>
            {!!(notice || status.message) &&
              <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice || status.message}</Text>}
          </View>
        </View>

        <View style={styles.clips}>
          <Text style={styles.heading}>Clips sauvegardés</Text>
          {!endpoint && <Text style={styles.hint}>Stockage distant à configurer pour activer l’envoi.</Text>}
          {!clips.length && <Text style={styles.hint}>Les clips d’incident apparaîtront ici.</Text>}
          {clips.map(clip => (
            <View key={clip.id} style={styles.clip}>
              <Text style={styles.body}>{clip.camera === 'rear' ? 'Vidéo arrière' : 'Vidéo avant'}</Text>
              <Text style={styles.hint}>
                {clip.savedAt ? `${new Date(clip.savedAt).toLocaleString('fr-FR')} · ` : ''}{uploadLabel(clip)}
              </Text>
              {!!clip.upload?.message && <Text style={styles.notice}>{clip.upload.message}</Text>}
              <View style={styles.actions}>
                <Action label="Lire" onPress={() => setPlaying(clip)} />
                {!!endpoint && !clip.upload && <Action label="Envoyer" disabled={busy} onPress={() => approve(clip)} />}
                {!!endpoint && clip.upload?.status === 'retry' &&
                  <Action label="Réessayer" disabled={busy} onPress={() => void action(() => flush(true))} />}
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
      {playing && <ClipPlayer clip={playing} close={() => setPlaying(undefined)} />}
    </View>
  );
}

const colors = {
  background: '#0B1216', surface: '#131E24', outline: '#2A3A42', text: '#E8F0F1',
  secondary: '#A8B9BC', accent: '#94EBCB', black: '#061612', warning: '#FBC899',
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingTop: (StatusBar.currentHeight ?? 24) + 20, paddingHorizontal: 20, paddingBottom: 40, gap: 24 },
  header: { gap: 4 },
  brand: { color: colors.text, fontSize: 36, fontWeight: '800', letterSpacing: -1.5 },
  subtitle: { color: colors.secondary, fontSize: 16 },
  card: { borderWidth: 1, borderColor: colors.outline, borderRadius: 20, backgroundColor: colors.surface, overflow: 'hidden' },
  preview: { aspectRatio: 1.55, backgroundColor: '#090F13', overflow: 'hidden' },
  previewOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center' },
  previewInactive: { backgroundColor: '#090F13' },
  cameraLabel: {
    position: 'absolute', top: 13, left: 13, borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7,
    flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#0E181DEB',
  },
  cameraText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#8FA4AA' },
  dotActive: { backgroundColor: '#FF8179' },
  previewPlaceholder: { color: colors.secondary, fontSize: 14 },
  cardBody: { padding: 16, gap: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  body: { color: colors.text, fontSize: 15, fontWeight: '600' },
  counter: { color: colors.accent, fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '600' },
  track: { height: 5, backgroundColor: colors.outline, borderRadius: 4, overflow: 'hidden' },
  progress: { height: '100%', backgroundColor: colors.accent },
  simulation: { paddingTop: 4, gap: 7 },
  action: {
    minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10,
    borderColor: colors.outline, borderWidth: 1, borderRadius: 10,
  },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  dimmed: { opacity: 0.45 },
  actionText: { color: colors.text, fontSize: 14, textAlign: 'center', fontWeight: '700' },
  primaryText: { color: colors.black },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  notice: { color: colors.warning, fontSize: 13, lineHeight: 19 },
  clips: { gap: 10 },
  heading: { color: colors.text, fontSize: 22, fontWeight: '700', letterSpacing: -0.5 },
  hint: { color: colors.secondary, fontSize: 14, lineHeight: 20 },
  clip: { borderColor: colors.outline, borderWidth: 1, borderRadius: 13, padding: 13, gap: 6 },
  player: {
    flex: 1, backgroundColor: colors.background, justifyContent: 'center', padding: 16, gap: 16,
  },
  video: { width: '100%', height: '65%' },
});
