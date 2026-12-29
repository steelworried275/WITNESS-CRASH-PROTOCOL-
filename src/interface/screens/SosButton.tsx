import { useRef, useState } from 'react';
import { Linking, Modal, ScrollView, Text, View } from 'react-native';
import type { DriverProfile, GeoPoint } from '../../shared/types';
import { call, canCall, canSendSms, requestEmergencyPermissions, sendSms } from '../emergencyNative';
import { alertRecipients, beginSos, callStatusText, emergencyCallNumber, sendToContacts, smsStatusText, type CallAttempt, type PhoneSms } from '../logic/emergency';
import { Button, Card, styles } from '../ui';

/** Une action volontaire qui fonctionne sans trajet, caméra, GPS ou serveur. */
export default function SosButton({ profile, location }: { profile: DriverProfile; location: () => GeoPoint | undefined }) {
  const [open, setOpen] = useState(false);
  const [sms, setSms] = useState<PhoneSms>('off');
  const [voice, setVoice] = useState<CallAttempt>();
  const [failed, setFailed] = useState<string[]>([]);
  const sending = useRef(false);
  const accepted = useRef<string[]>([]);
  const text = useRef('');
  const number = emergencyCallNumber(profile);
  const recipients = alertRecipients(profile);

  async function send(recipients: string[], message: string) {
    if (!canSendSms()) return { status: 'unavailable' as const, failed: recipients, sent: [] };
    return sendToContacts(recipients, message, sendSms);
  }

  async function start() {
    if (sending.current) return;
    sending.current = true;
    setOpen(true);
    setSms('sending');
    setVoice(undefined);
    setFailed([]);
    accepted.current = [];
    try {
      const place = location();
      if ((recipients.length && !canSendSms()) || (number && !canCall())) await requestEmergencyPermissions();
      const attempt = beginSos(profile, place, { send, call: phone => call(phone, true) });
      text.current = attempt.text;
      void attempt.voice.then(setVoice);
      const result = await attempt.sms;
      accepted.current = result.sent;
      setSms(result.status);
      setFailed(result.failed);
    } catch {
      setSms('unknown');
      setVoice(previous => previous ?? 'failed');
    } finally {
      sending.current = false;
    }
  }

  async function retry() {
    if (sending.current) return;
    sending.current = true;
    setSms('sending');
    try {
      if (!canSendSms()) await requestEmergencyPermissions();
      const result = await send(failed, text.current);
      accepted.current = [...new Set([...accepted.current, ...result.sent])];
      setSms(accepted.current.length === recipients.length ? 'sent' : accepted.current.length ? 'partial' : result.status);
      setFailed(result.failed);
    } catch {
      setSms('unknown');
      setFailed([]);
    } finally {
      sending.current = false;
    }
  }

  return (
    <>
      <Button label="SOS · Envoyer un SMS et appeler" kind="danger" big onPress={() => void start()} />
      <Modal visible={open} animationType="fade" onRequestClose={() => { if (!sending.current) setOpen(false); }}>
        <View style={styles.screen}>
          <ScrollView contentContainerStyle={styles.content}>
            <Text style={styles.title}>SOS</Text>
            <Card>
              <Text style={styles.body}>SMS aux contacts d’urgence</Text>
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                {recipients.length ? smsStatusText[sms] : 'Ajoutez un contact d’urgence dans votre profil.'}
              </Text>
              {!!failed.length && <Button label="Réessayer les SMS en échec" disabled={sms === 'sending'} onPress={() => void retry()} />}
            </Card>
            <Card>
              <Text style={styles.body}>Appel</Text>
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                {number ? (voice ? callStatusText(voice, number) : `Préparation de l’appel au ${number}…`) : 'Indiquez le numéro à appeler dans votre profil.'}
              </Text>
              {!!number && (voice === 'failed' || voice === 'dialer') && (
                <Button label={`Appeler ${number}`} kind="danger" onPress={() => void call(number, true).then(setVoice)} />
              )}
            </Card>
            {sms === 'unavailable' && !!recipients.length && (
              <Button label="Paramètres du téléphone" onPress={() => void Linking.openSettings().catch(() => {})} />
            )}
            <Button label="Fermer" disabled={sms === 'sending'} onPress={() => setOpen(false)} />
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}
