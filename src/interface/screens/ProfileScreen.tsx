import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import type { DriverProfile, EmergencyContact } from '../../shared/types';
import { cleanProfile, normalizePhone, validateProfile } from '../logic/profile';
import { alertRecipients, mergeSmsStatus, type SmsStatus } from '../logic/emergency';
import { requestEmergencyPermissions, sendSmsReliably } from '../emergencyNative';
import { Button, Card, Field, Toggle, styles } from '../ui';

export default function ProfileScreen({ initial, firstLaunch, onSave, onBack, onOpenCameraTools }: {
  initial: DriverProfile;
  firstLaunch: boolean;
  onSave: (profile: DriverProfile) => void;
  onBack: () => void;
  onOpenCameraTools: () => void;
}) {
  const [profile, setProfile] = useState(initial);
  const [errors, setErrors] = useState<string[]>([]);
  const [testSms, setTestSms] = useState<Record<string, SmsStatus> | 'denied' | 'none'>();

  /** Vérifie avant de rouler que les SMS partent bien de ce téléphone et arrivent chez les contacts. */
  async function sendTestSms() {
    const numbers = alertRecipients(profile);
    if (!numbers.length) {
      setTestSms('none');
      return;
    }
    if (!(await requestEmergencyPermissions())) {
      setTestSms('denied');
      return;
    }
    setTestSms(Object.fromEntries(numbers.map(number => [number, 'sending' as SmsStatus])));
    const name = profile.fullName.trim() || 'un conducteur';
    await sendSmsReliably(
      numbers,
      `Test Witness : vous etes contact d'urgence de ${name}. Aucune action necessaire.`,
      (number, status) => setTestSms(previous =>
        typeof previous === 'object' ? { ...previous, [number]: mergeSmsStatus(previous[number], status) } : previous),
    );
  }

  const set = <K extends keyof DriverProfile>(key: K) => (value: DriverProfile[K]) =>
    setProfile(previous => ({ ...previous, [key]: value }));

  function setContact(index: number, change: Partial<EmergencyContact>) {
    setProfile(previous => ({
      ...previous,
      contacts: previous.contacts.map((contact, at) => at === index ? { ...contact, ...change } : contact),
    }));
  }

  function save() {
    const problems = validateProfile(profile);
    setErrors(problems);
    if (!problems.length) onSave(cleanProfile(profile));
  }

  return (
    <KeyboardAvoidingView behavior="height" style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.title}>{firstLaunch ? 'Bienvenue sur Witness' : 'Profil conducteur'}</Text>
          <Text style={styles.subtitle}>
            {firstLaunch
              ? 'Ces informations servent à prévenir vos proches et votre assureur en cas d’accident.'
              : 'Modifiez vos informations, vos contacts et vos réglages.'}
          </Text>
        </View>

        <Card>
          <Text style={styles.heading}>Conducteur</Text>
          <Field label="Nom complet" value={profile.fullName} onChangeText={set('fullName')} autoComplete="name" />
          <Field label="Téléphone" value={profile.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        </Card>

        <Card>
          <Text style={styles.heading}>Véhicule et assurance</Text>
          <Field label="Immatriculation" value={profile.plate} onChangeText={set('plate')} autoCapitalize="characters" />
          <Field label="Assureur" value={profile.insurer} onChangeText={set('insurer')} />
          <Field label="Numéro de police" value={profile.policyNumber} onChangeText={set('policyNumber')} />
        </Card>

        <Card>
          <Text style={styles.heading}>Contacts d’urgence</Text>
          <Text style={styles.hint}>Ils reçoivent un SMS avec votre position si vous ne répondez pas après un accident grave.</Text>
          {profile.contacts.map((contact, index) => (
            <View key={index} style={{ gap: 8 }}>
              <Field label={`Contact ${index + 1} : nom`} value={contact.name} onChangeText={name => setContact(index, { name })} />
              <Field
                label={`Contact ${index + 1} : téléphone`}
                value={contact.phone}
                onChangeText={phone => setContact(index, { phone })}
                keyboardType="phone-pad"
              />
              {profile.contacts.length > 1 && (
                <Button
                  label="Retirer ce contact"
                  onPress={() => set('contacts')(profile.contacts.filter((_, at) => at !== index))}
                />
              )}
            </View>
          ))}
          {profile.contacts.length < 3 && (
            <Button label="Ajouter un contact" onPress={() => set('contacts')([...profile.contacts, { name: '', phone: '' }])} />
          )}
        </Card>

        <Card>
          <Text style={styles.heading}>Numéro à appeler après une alerte</Text>
          <Field
            label="Numéro des secours"
            value={profile.emergencyNumber}
            onChangeText={set('emergencyNumber')}
            keyboardType="phone-pad"
          />
          <Text style={styles.notice}>
            Pendant les tests, indiquez le numéro d’un membre de l’équipe, jamais un vrai numéro d’urgence.
            Vérifiez le numéro officiel avant toute utilisation réelle.
          </Text>
        </Card>

        <Card>
          <Text style={styles.heading}>Réglages</Text>
          <Toggle
            label="Filmer l’habitacle après un accident grave"
            hint="Accord des occupants requis. La caméra avant filme 25 secondes sans son, uniquement après un accident grave."
            value={profile.cabinConsent}
            onChange={set('cabinConsent')}
          />
          <Toggle
            label="Trajets automatiques"
            hint="Démarre au-delà de 10 km/h pendant une minute ; s’arrête après 5 minutes à l’arrêt."
            value={profile.autoTrip}
            onChange={set('autoTrip')}
          />
          <Toggle
            label="SMS et appel automatiques depuis ce téléphone"
            hint="Sans réaction à la fin des 30 secondes, le téléphone envoie un SMS à vos contacts (même sans internet) et appelle votre premier contact sur haut-parleur, avec un message vocal."
            value={profile.autoAlerts}
            onChange={set('autoAlerts')}
          />
          {profile.autoAlerts && (
            <View style={{ gap: 6 }}>
              <Button label="Envoyer un SMS de test à mes contacts" onPress={() => void sendTestSms()} />
              {testSms === 'none' && <Text style={styles.notice}>Ajoutez d’abord un contact avec un numéro.</Text>}
              {testSms === 'denied' && <Text style={styles.notice}>Autorisez l’envoi de SMS pour faire le test.</Text>}
              {typeof testSms === 'object' && Object.entries(testSms).map(([number, status]) => (
                <Text key={number} style={styles.text}>
                  {profile.contacts.find(contact => normalizePhone(contact.phone) === number)?.name || number} : {
                    { sending: 'envoi…', retrying: 'nouvel essai…', sent: 'envoyé, en attente de l’accusé de réception',
                      delivered: 'reçu ✓', undelivered: 'non remis', failed: 'échec : vérifiez le réseau et le crédit' }[status]}
                </Text>
              ))}
            </View>
          )}
        </Card>

        {!!errors.length && (
          <Card>
            {errors.map(error => <Text key={error} style={styles.notice}>{error}</Text>)}
          </Card>
        )}

        <Button label="Enregistrer" kind="primary" onPress={save} />
        {!firstLaunch && <Button label="Retour sans enregistrer" onPress={onBack} />}
        {!firstLaunch && <Button label="Outils caméra (test)" onPress={onOpenCameraTools} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
