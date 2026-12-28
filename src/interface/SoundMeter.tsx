import { useEffect } from 'react';
import { File } from 'expo-file-system';
import { RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { detection } from '../shared/detection';

/** Environ 4 mesures du niveau sonore par seconde. */
const SAMPLE_MS = 250;
/** Le fichier temporaire du micro est jeté et recommencé régulièrement pour rester minuscule. */
const RESTART_MS = 5 * 60_000;

/**
 * F04 : mesure le niveau sonore de l'habitacle pendant un trajet, pour la détection d'accident.
 * RG09 : aucun son n'est conservé. Android oblige à écrire le micro dans un fichier pour en
 * lire le niveau ; ce fichier temporaire, en très basse qualité, est supprimé à chaque arrêt.
 */
export default function SoundMeter() {
  const recorder = useAudioRecorder({ ...RecordingPresets.LOW_QUALITY, numberOfChannels: 1, isMeteringEnabled: true });

  useEffect(() => {
    let stopped = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    let restart: ReturnType<typeof setTimeout> | undefined;

    async function discard() {
      const uri = recorder.uri;
      try { await recorder.stop(); } catch { /* déjà arrêté */ }
      try {
        if (uri) {
          const file = new File(uri);
          if (file.exists) file.delete();
        }
      } catch { /* fichier déjà supprimé */ }
    }

    async function begin() {
      try {
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        if (stopped) return;
        recorder.record();
        poll = setInterval(() => {
          const level = recorder.getStatus().metering;
          if (typeof level === 'number' && Number.isFinite(level)) {
            detection.sound.emit({ levelDb: level, at: Date.now() });
          }
        }, SAMPLE_MS);
        restart = setTimeout(() => {
          if (poll) clearInterval(poll);
          void discard().then(() => { if (!stopped) void begin(); });
        }, RESTART_MS);
      } catch {
        // Micro indisponible : la détection continue avec le choc et la vitesse.
      }
    }

    void begin();
    return () => {
      stopped = true;
      if (poll) clearInterval(poll);
      if (restart) clearTimeout(restart);
      void discard();
    };
  }, [recorder]);

  return null;
}
