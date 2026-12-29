import { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, Vibration, View } from 'react-native';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import alarmSound from '../../../assets/sounds/alarm.wav';
import type { DriverProfile } from '../../shared/types';
import { displaySeconds, elapsedRatio } from '../logic/countdown';
import { alertRecipients, callStatusText, smsStatusText, unsentRecipients } from '../logic/emergency';
import type { FlowState } from '../useIncidentFlow';
import { Button, Card, Toggle, colors, styles, topInset } from '../ui';

type Actions = {
  cancel: () => void;
  declareClaim: (towTruck: boolean) => void;
  dismiss: () => void;
  callEmergency: () => void;
  closeAlert: () => void;
  cancelAutoCall: () => void;
  retryPhoneSms: () => void;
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
  const simulated = state.collision?.simulated === true;
  return (
    <View style={[styles.screen, local.urgent]}>
      <ScrollView contentContainerStyle={[styles.content, local.centered]}>
        <Text style={local.kicker}>{simulated ? 'Simulation d’accident grave' : 'Accident grave détecté'}</Text>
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
        {!simulated && !!profile.emergencyNumber && (
          <Button label={`Appeler ${profile.emergencyNumber}`} kind="danger" big onPress={actions.callEmergency} />
        )}
        <CallStatus autoCall={state.autoCall} />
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
              <Text style={styles.text}>Occupants détectés : {state.observation.occupants}</Text>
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

function CallStatus({ autoCall }: { autoCall: FlowState['autoCall'] }) {
  switch (autoCall.state) {
    case 'cancelled': return <Text style={styles.hint}>Appel automatique annulé.</Text>;
    case 'requesting': return <Text style={styles.text}>Demande d’appel en cours…</Text>;
    case 'requested':
    case 'dialer':
    case 'failed':
      return <Text accessibilityLiveRegion="polite" style={styles.text}>{callStatusText(autoCall.state, autoCall.number)}</Text>;
    default: return null;
  }
}

function AlertSent({ state, now, profile, actions }: {
  state: FlowState;
  now: number;
  profile: DriverProfile;
  actions: Actions;
}) {
  const autoCall = state.autoCall;
  const callIn = autoCall.state === 'pending' ? Math.max(0, Math.ceil((autoCall.at - now) / 1000)) : 0;
  const simulated = state.collision?.simulated === true;
  const recipients = alertRecipients(profile);
  const awaiting = unsentRecipients(recipients, state.serverRecipients, state.phoneRecipients).length;
  const accepted = recipients.length - awaiting;
  const retryable = unsentRecipients(state.retryRecipients, state.serverRecipients, state.phoneRecipients);
  return (
    <View style={[styles.screen, local.urgent]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.title}>{simulated ? 'Fin de la simulation' : 'Alerte d’urgence'}</Text>
          {simulated ? <Text style={styles.subtitle}>Les SMS et les appels sont désactivés en mode démo.</Text> : (
            <Text accessibilityLiveRegion="polite" style={styles.subtitle}>
              {accepted > 0 ? `SMS pris en charge pour ${accepted} contact(s) sur ${recipients.length}. Réception à confirmer.`
                : state.serverSms === 'failed' ? 'Le relais serveur n’a accepté aucun SMS.'
                  : 'Aucun envoi de SMS confirmé pour le moment.'}
            </Text>
          )}
          {!simulated && state.phoneSms !== 'off' && <Text style={styles.text}>{smsStatusText[state.phoneSms]}</Text>}
        </View>
        {autoCall.state === 'pending' && (
          <Card>
            <Text accessibilityRole="timer" style={styles.heading}>
              Appel au {autoCall.number} dans {callIn} s
            </Text>
            <Text style={styles.hint}>Sans réaction, le téléphone appelle ce contact sur haut-parleur.</Text>
            <Button label="Je vais bien : annuler l’appel" kind="primary" big onPress={actions.cancelAutoCall} />
          </Card>
        )}
        <CallStatus autoCall={autoCall} />
        {state.priority === 'high' && (
          <Text style={styles.notice}>Priorité haute : un occupant ne réagissait pas.</Text>
        )}
        {!simulated && !!profile.emergencyNumber && (
          <Button label={`Appeler ${profile.emergencyNumber}`} kind="danger" big
            disabled={autoCall.state === 'requesting'} onPress={actions.callEmergency} />
        )}
        {!!retryable.length && <Button label="Réessayer les SMS en échec" onPress={actions.retryPhoneSms} />}
        <Button label="Fermer" onPress={actions.closeAlert} disabled={state.phoneSms === 'sending'
          || autoCall.state === 'pending' || autoCall.state === 'requesting'} />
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
