import { useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import type { DriverProfile } from '../../shared/types';
import type { Recovery } from '../useIncidentFlow';
import { Button, Card, Toggle, styles } from '../ui';

/**
 * F15 : au redémarrage, si un accident avait été détecté avant l'arrêt de l'application,
 * on demande au conducteur s'il va bien, puis on propose la déclaration ou l'appel.
 */
export default function RecoveryPrompt({ recovery, profile, onOk, onClaim, onCall, onClose }: {
  recovery?: Recovery;
  profile: DriverProfile;
  onOk: () => void;
  onClaim: (towTruck: boolean) => void;
  onCall: () => void;
  onClose: () => void;
}) {
  const [towTruck, setTowTruck] = useState(false);
  if (!recovery) return null;
  const when = new Date(recovery.detectedAt).toLocaleString('fr-FR', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
  const severe = recovery.severity === 'severe';
  const status = statusText(recovery.status);

  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <Text style={styles.title}>Vous allez bien ?</Text>
            <Text style={styles.subtitle}>
              Un accident {severe ? 'grave' : 'mineur'} a été détecté le {when}, juste avant l’arrêt de
              Witness ou du téléphone.
            </Text>
          </View>
          {!!status && <Card><Text style={styles.text}>{status}</Text></Card>}
          {!!recovery.error && <Text style={styles.notice}>{recovery.error}</Text>}

          <Button label="Je vais bien" kind="primary" big disabled={recovery.busy} onPress={onOk} />

          {recovery.status !== 'claim_sent' && recovery.status !== 'countdown' && (
            <Card>
              <Text style={styles.heading}>Déclarer un sinistre ?</Text>
              <Text style={styles.text}>
                Rien n’est envoyé sans votre accord. La déclaration part chez {profile.insurer || 'votre assureur'} avec
                l’heure, la position et les vidéos.
              </Text>
              <Toggle label="Demander une dépanneuse" value={towTruck} onChange={setTowTruck} />
              <Button label="Déclarer le sinistre" disabled={recovery.busy} onPress={() => onClaim(towTruck)} />
            </Card>
          )}

          <Button
            label={`Appeler les secours (${profile.emergencyNumber})`}
            kind="danger"
            disabled={!profile.emergencyNumber}
            onPress={onCall}
          />
          <Button label="Fermer" disabled={recovery.busy} onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

function statusText(status: Recovery['status']) {
  switch (status) {
    case 'alert_sent': return 'Une alerte est enregistrée. Vérifiez auprès de vos contacts s’ils ont reçu le SMS.';
    case 'alert_failed': return 'Le relais serveur n’a pas confirmé l’envoi du SMS. Vérifiez auprès de vos contacts.';
    case 'countdown': return 'L’alerte n’est pas encore partie : appuyez sur « Je vais bien » pour l’annuler.';
    case 'cancelled': return 'L’alerte avait été annulée.';
    case 'claim_sent': return 'La déclaration de sinistre a déjà été envoyée.';
    default: return '';
  }
}
