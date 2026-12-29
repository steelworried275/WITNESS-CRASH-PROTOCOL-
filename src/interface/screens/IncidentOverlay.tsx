import { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, Vibration, View } from 'react-native';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import alarmSound from '../../../assets/sounds/alarm.wav';
import type { DriverProfile } from '../../shared/types';
import { displaySeconds, elapsedRatio } from '../logic/countdown';
import { normalizePhone } from '../logic/profile';
import { smsSummary, type SmsStatus } from '../logic/emergency';
import type { FlowState } from '../useIncidentFlow';
import { Button, Card, Toggle, colors, styles, topInset } from '../ui';

type Actions = {
  cancel: () => void;
  declareClaim: (towTruck: boolean) => void;
  dismiss: () => void;
  callEmergency: () => void;
  closeAlert: () => void;
  stopVoice: () => void;
};

/** Écrans d'incident, affichés par-dessus l'écran de trajet pour que la caméra continue. */
export default function IncidentOverlay({ state, remaining, now, profile, actions }: {
  state: FlowState;
  remaining: number;
  now: number;
  profile: DriverProfile;
  actions: Actions;
}) {
  if (state.phase === 'idle') return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      {state.phase === 'severe' && <Countdown state={state} remaining={remaining} profile={profile} actions={actions} />}
      {state.phase === 'minor' && <MinorIncident state={state} profile={profile} actions={actions} />}
      {state.phase === 'alert' && <AlertSent state={state} now={now} profile={profile} actions={actions} />}
    </Modal>
  );
}

/** Alarme sonore en boucle et vibrations, tant que le compte à rebours est affiché. */
function useAlarm() {
  const player = useAudioPlayer(alarmSound);
  const status = useAudioPlayerStatus(player);
  // Relance la lecture dès que le son est chargé (le premier appel peut arriver trop tôt).
  useEffect(() => {
    if (status.isLoaded && !status.playing) player.play();
  }, [player, status.isLoaded, status.playing]);
  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    player.loop = true;
    player.volume = 1;
    player.play();
    Vibration.vibrate([0, 700, 500], true);
    return () => {
      Vibration.cancel();
      try { player.pause(); } catch { /* lecteur déjà libéré */ }
    };
  }, [player]);
}

function Countdown({ state, remaining, profile, actions }: {
  state: FlowState;
  remaining: number;
  profile: DriverProfile;
  actions: Actions;
}) {
  useAlarm();
  const seconds = displaySeconds(remaining);
  const high = state.priority === 'high';
  const contacts = profile.contacts.map(contact => contact.name).join(', ');
  return (
    <View style={[styles.screen, local.urgent]}>
      <ScrollView contentContainerStyle={[styles.content, local.centered]}>
        <Text style={local.kicker}>Accident grave détecté</Text>
        <Text
          accessibilityRole="timer"
          accessibilityLabel={`${seconds} secondes avant l’alerte`}
          style={local.seconds}
        >
          {seconds}
        </Text>
        <Text style={[styles.subtitle, local.centerText]}>
          {remaining > 0
            ? `secondes avant d’alerter ${contacts || 'vos contacts'}`
            : 'Envoi de l’alerte…'}
        </Text>
        <View style={local.track}>
          <View style={[local.progress, { width: `${elapsedRatio(remaining) * 100}%` }]} />
        </View>
        {high && (
          <View style={[styles.badge, { backgroundColor: colors.danger, alignSelf: 'center' }]}>
            <Text style={[styles.badgeText, { color: colors.black }]}>Priorité haute : occupant sans réaction</Text>
          </View>
        )}

        <Button label="Je vais bien" kind="primary" big disabled={state.busy || remaining === 0} onPress={actions.cancel} />
        {!!profile.emergencyNumber && (
          <Button label={`Appeler les secours (${profile.emergencyNumber})`} kind="danger" big onPress={actions.callEmergency} />
        )}
        {!!state.error && <Text style={styles.notice}>{state.error}</Text>}
        {state.offline && (
          <Text style={[styles.notice, local.centerText]}>
            Serveur injoignable : le compte à rebours continue sur le téléphone.
          </Text>
        )}

        <Card>
          <Text style={styles.body}>Habitacle</Text>
          <Text style={styles.hint}>{cabinText(state)}</Text>
          {state.observation && (
            <View style={{ gap: 4 }}>
              <Text style={styles.body}>Observations de l’IA (indicatives)</Text>
              <Text style={styles.text}>
                {state.observation.occupants
                  ? `Visages détectés : ${state.observation.occupants}`
                  : 'Aucun visage détecté (cadrage, lumière ou lunettes).'}
              </Text>
              {state.observation.eyesOpen !== undefined &&
                <Text style={styles.text}>Yeux ouverts : {state.observation.eyesOpen ? 'oui' : 'non'}</Text>}
              {state.observation.moving !== undefined &&
                <Text style={styles.text}>Mouvement : {state.observation.moving ? 'oui' : 'non'}</Text>}
              <Text style={styles.hint}>L’IA peut seulement accélérer l’alerte, jamais l’annuler.</Text>
            </View>
          )}
        </Card>
      </ScrollView>
    </View>
  );
}

function cabinText(state: FlowState) {
  switch (state.cabin) {
    case 'no-consent': return 'Caméra intérieure désactivée : pas d’accord des occupants dans le profil.';
    case 'recording': return 'Caméra avant : enregistrement de 25 secondes en cours, sans son.';
    case 'saved': return 'Clip de l’habitacle sauvegardé.';
    case 'failed': return 'La caméra avant n’a pas pu filmer.';
    default: return 'Sauvegarde du clip de la route…';
  }
}

function MinorIncident({ state, profile, actions }: {
  state: FlowState;
  profile: DriverProfile;
  actions: Actions;
}) {
  const [towTruck, setTowTruck] = useState(false);
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.title}>Accident mineur détecté</Text>
          <Text style={styles.subtitle}>
            Le clip vidéo de la route est sauvegardé sur votre téléphone. Rien n’est envoyé sans votre accord.
          </Text>
        </View>
        <Card>
          <Text style={styles.heading}>Déclarer un sinistre ?</Text>
          <Text style={styles.text}>
            {profile.insurer
              ? `La déclaration part chez ${profile.insurer} avec l’heure, la position et la vidéo.`
              : 'La déclaration part chez votre assureur avec l’heure, la position et la vidéo.'}
          </Text>
          <Toggle
            label="Demander une dépanneuse"
            hint="Votre position est transmise au dépanneur."
            value={towTruck}
            onChange={setTowTruck}
          />
        </Card>
        {!!state.error && <Text style={styles.notice}>{state.error}</Text>}
        {state.offline && <Text style={styles.notice}>Serveur injoignable pour l’instant. La déclaration sera réessayée.</Text>}
        <Button
          label={state.busy ? 'Envoi…' : 'Déclarer le sinistre'}
          kind="primary"
          big
          disabled={state.busy}
          onPress={() => actions.declareClaim(towTruck)}
        />
        <Button label="Ignorer" disabled={state.busy} onPress={actions.dismiss} />
      </ScrollView>
    </View>
  );
}

const smsLabel: Record<SmsStatus, string> = {
  sending: 'envoi…',
  retrying: 'pas de réseau, nouvel essai…',
  sent: 'envoyé',
  delivered: 'reçu ✓',
  undelivered: 'envoyé, non remis',
  failed: 'échec (réseau ou crédit)',
};

function AlertSent({ state, profile, actions }: {
  state: FlowState;
  now: number;
  profile: DriverProfile;
  actions: Actions;
}) {
  const sent = state.alertSentByServer;
  const names = profile.contacts.map(contact => contact.name).join(', ');
  const statuses = typeof state.phoneSms === 'object' ? state.phoneSms : undefined;
  const summary = statuses ? smsSummary(statuses) : undefined;
  const phoneSent = !!summary?.reached;
  const contactName = (number: string) =>
    profile.contacts.find(contact => normalizePhone(contact.phone) === number)?.name || number;
  const autoCall = state.autoCall;
  return (
    <View style={[styles.screen, local.urgent]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.title}>{sent || phoneSent ? 'Alerte envoyée' : 'Alerte en cours'}</Text>
          <Text style={styles.subtitle}>
            {sent
              ? `Le serveur Witness a prévenu ${names || 'vos contacts'}.`
              : phoneSent
                ? 'Pas de connexion internet : l’alerte est partie par SMS depuis ce téléphone.'
                : 'Pas de connexion au serveur : le téléphone essaie de prévenir vos contacts par SMS.'}
          </Text>
        </View>
        {statuses && (
          <Card>
            <Text style={styles.body}>SMS depuis ce téléphone</Text>
            {Object.entries(statuses).map(([number, status]) => (
              <Text key={number} style={styles.text}>{contactName(number)} : {smsLabel[status]}</Text>
            ))}
            {!!summary?.failed && !summary.pending && (
              <Text style={styles.notice}>Certains SMS ne sont pas partis : appelez vous-même si vous le pouvez.</Text>
            )}
          </Card>
        )}
        {state.phoneSms === 'unavailable' && (
          <Text style={styles.notice}>SMS non autorisés : autorisez les SMS pour Witness dans les réglages Android.</Text>
        )}
        {autoCall.state !== 'off' && (
          <Card>
            <Text style={styles.body}>
              {autoCall.direct
                ? `Appel de ${autoCall.name} lancé sur haut-parleur.`
                : `Appel de ${autoCall.name} : appuyez sur Appeler dans le clavier.`}
            </Text>
            {autoCall.state === 'speaking' && (
              <>
                <Text style={styles.hint}>Un message vocal explique l’accident pendant l’appel.</Text>
                <Button label="Arrêter le message vocal" onPress={actions.stopVoice} />
              </>
            )}
          </Card>
        )}
        {state.priority === 'high' && (
          <Text style={styles.notice}>Priorité haute : un occupant ne réagissait pas.</Text>
        )}
        <Button
          label={`Appeler les secours (${profile.emergencyNumber})`}
          kind="danger"
          big
          disabled={!profile.emergencyNumber}
          onPress={() => { actions.stopVoice(); actions.callEmergency(); }}
        />
        <Button label="Fermer" onPress={actions.closeAlert} />
      </ScrollView>
    </View>
  );
}

const local = StyleSheet.create({
  urgent: { backgroundColor: colors.dangerDeep },
  centered: { paddingTop: topInset + 12, alignItems: 'stretch' },
  kicker: { color: colors.danger, fontSize: 18, fontWeight: '800', textAlign: 'center', textTransform: 'uppercase' },
  seconds: {
    color: colors.text, fontSize: 120, fontWeight: '800', textAlign: 'center',
    fontVariant: ['tabular-nums'], letterSpacing: -4,
  },
  centerText: { textAlign: 'center' },
  track: { height: 8, backgroundColor: colors.outline, borderRadius: 4, overflow: 'hidden' },
  progress: { height: '100%', backgroundColor: colors.danger },
});
