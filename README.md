# WITNESS-CRASH-PROTOCOOL-

Base Android de Witness pour la première partie du projet, **caméra et vidéo**. La caméra arrière enregistre en continu quand l’écran de capture est actif. À la simulation d’un incident, le module conserve jusqu’à 60 secondes de vidéo dans un fichier MP4 privé. Une simulation grave permet de basculer vers la caméra avant pendant 25 secondes, après confirmation du consentement des occupants. Les deux caméras enregistrent sans son.

## Structure du projet

```text
App.tsx                    Point de départ : affiche l’interface mobile (src/interface)
assets/sounds/alarm.wav    Alarme du compte à rebours
index.ts                   Point d’entrée Expo
app.json                   Configuration Android et autorisation caméra
src/video/
  VideoScreen.tsx          Aperçu, simulation d’incident et lecture des clips
  index.ts                 API à importer par le reste de l’équipe
  native.ts                Interface TypeScript du module caméra
  clips.ts                 Clips locaux et file d’envoi
  tus.ts                   Transferts reprenables
modules/witness-video/     Module Kotlin de capture, tampon et sauvegarde MP4
test/tus.test.mts          Tests de reprise d’envoi
src/shared/                Contrats partagés entre les cinq parties (types, événements, API)
  mocks/                   Faux serveur et fausse IA en attendant les parties 2 et 4
src/interface/             Partie 3 : interface mobile
  AppShell.tsx             Navigation, profil, trajet et écrans d’incident
  useIncidentFlow.ts       Déroulement d’un incident, de la détection à l’alerte
  logic/                   Règles testables : compte à rebours, trajets automatiques, profil
  screens/                 Écrans : trajet, profil, compte à rebours, sinistre, alerte
test/interface.test.mts    Tests de la partie 3 et du faux serveur
```

## Démarrer sur Android

Prérequis pour le build local · Node.js 22+, JDK 17, SDK Android configuré et téléphone Android 10+ avec le débogage USB activé. Le projet utilise un build de développement Expo avec un module Kotlin. [Documentation Expo](https://docs.expo.dev/get-started/set-up-your-environment/?platform=android&device=physical&mode=development-build&buildEnv=local)

```sh
npm ci
npm run android -- --device
```

Sur le téléphone, autoriser la caméra et démarrer l’enregistrement. Attendre que le tampon atteigne 60 secondes, puis choisir **Mineur** ou **Grave**. Lire le clip dans **Clips sauvegardés**. Le fichier arrière démarre sur une image clé H.264, ce qui peut réduire légèrement sa durée. Si le tampon était en cours de remplissage, le clip utilise les images déjà capturées. [Android MediaMuxer](https://developer.android.com/reference/android/media/MediaMuxer)

Pour rouvrir le serveur de développement, utiliser `npm start`. Android met fin à la capture quand l’application quitte le premier plan ou que l’écran se verrouille. Les clips finalisés restent lisibles après redémarrage de l’application. L’arrêt efface le tampon en mémoire.

## Intégration dans Witness

Le module natif se trouve dans `modules/witness-video`. Expo le découvre avec l’autolinking. Dans ce projet, importer les fonctions et les types ci-dessous depuis `src/video`. Pour intégrer le module dans une autre application Expo, copier `modules/witness-video` et `src/video`, installer les dépendances Expo correspondantes, déclarer la permission caméra et reconstruire le client Android. L’enregistrement continu s’appuie sur **Camera2 et MediaCodec** pour conserver les images H.264 en mémoire au fil de l’encodage. [Modules locaux Expo](https://docs.expo.dev/workflow/customizing/), [sessions Camera2](https://developer.android.com/media/camera/camera2/capture-sessions-requests)

| Événement | Appel |
| --- | --- |
| Début / fin d’un trajet | `dashcam.startRear()` / `dashcam.stop()`, sur la référence de `DashcamPreview` |
| Incident détecté | `await dashcam.preserveRear(incidentId)` |
| Incident grave, clip arrière conservé et accord des occupants | `await dashcam.captureFront(incidentId, 'severe', true)` |
| Consultation des fichiers locaux | `await listClips()`, puis utiliser la propriété `uri` du clip |
| Transfert du clip autorisé | `await queueClip(clip)`, puis `await runUploadQueue(resolveUploadTarget)` |

Réutiliser le même identifiant pour les deux vidéos d’un incident. L’identifiant accepte de 1 à 64 lettres ASCII, chiffres, tirets ou tirets bas. `newIncidentId()` fournit un UUID pour les simulations. La sauvegarde renvoie l’identifiant de l’incident une fois le MP4 finalisé. Le cycle de la caméra arrière reste actif après la sauvegarde arrière et s’arrête lors du passage à la caméra avant. Appeler `startRear()` pour lancer un nouveau tampon après le clip avant.

## Interface mobile (partie 3)

L’application s’ouvre sur le profil conducteur au premier lancement, puis sur l’écran de trajet.

| Écran | Contenu |
| --- | --- |
| Profil | Conducteur, véhicule et assurance, 1 à 3 contacts d’urgence, numéro à appeler, accord des occupants pour filmer l’habitacle, trajets automatiques |
| Trajet | Démarrer / terminer un trajet, aperçu caméra, vitesse, mode démonstration |
| Compte à rebours (accident grave) | Alarme et vibrations, secondes restantes selon le serveur, bouton « Je vais bien », état de la caméra avant, observations de l’IA si disponibles |
| Accident mineur | Proposition de déclaration, option dépanneuse ; rien n’est envoyé sans confirmation |
| Alerte | Confirmation de l’envoi, bouton d’appel du numéro configuré |

Règles appliquées par l’interface :

- **Le serveur fait foi pour le compte à rebours.** L’écran affiche l’échéance renvoyée par le serveur, corrigée du décalage d’horloge. Sans réponse du serveur, le téléphone compte 30 secondes lui-même puis propose d’appeler les secours.
- **L’IA peut seulement accélérer l’alerte (RG01).** Une observation « occupant sans réaction » raccourcit l’échéance ; elle ne l’annule jamais. Sans accord des occupants, la caméra avant et l’IA ne sont pas utilisées.
- **Une déclaration de sinistre mineur attend la confirmation du conducteur (RG03).** Les clips de l’incident ne sont mis en file d’envoi qu’après cette confirmation.
- **Les détections ne sont prises en compte que pendant un trajet**, un incident à la fois.

### Mode démonstration

Sur l’écran de trajet : démarrer un trajet, puis **Accident mineur** ou **Accident grave**. Les interrupteurs **Occupant sans réaction** et **Serveur injoignable** testent le raccourcissement du compte à rebours et le fonctionnement hors connexion. **Rouler à 50 km/h** puis **S’arrêter** testent les trajets automatiques (1 minute pour démarrer, 5 minutes pour s’arrêter). Pendant les tests, le numéro à appeler doit être celui d’un membre de l’équipe.

## Contrats partagés (`src/shared`)

Toute modification de `src/shared` doit être validée par les membres concernés.

- **Partie 2, capteurs :** envoyer les détections avec `detection.collision.emit({ severity, detectedAt, ... })` et la vitesse avec `detection.speed.emit({ speedKmh, at })`. L’interface fait le reste.
- **Partie 4, backend :** implémenter l’interface `IncidentApi` (`src/shared/incidentApi.ts`) avec Supabase, puis la passer à l’application : `<AppShell api={supabaseApi} />` dans `App.tsx`. `MockIncidentApi` décrit le comportement attendu et ses tests servent de référence. `reportIncident` doit être idempotent.
- **Observations de l’IA (facultatif) :** implémenter `ObservationProvider` (`src/shared/observations.ts`), par exemple avec ML Kit, à la place de la simulation.
- **Partie 1, caméra :** l’interface appelle `startRear`, `stop`, `preserveRear` et `captureFront` via `DashcamPreview`, et `queueClip` / `runUploadQueue` après une déclaration. L’écran de test caméra reste accessible depuis le profil (**Outils caméra**).

## Reprise des envois

Pour la démonstration, copier `.env.example` vers `.env` puis renseigner `EXPO_PUBLIC_WITNESS_TUS_URL` avec un point de terminaison TUS HTTPS de test qui accepte la création de transferts. La démo propose d’autoriser l’envoi clip par clip. L’adresse est intégrée au client Expo et doit être publique au sens de non secrète.

Pour Supabase Storage, le résolveur `resolveUploadTarget(clip)` fournit l’URL TUS, les en-têtes de session ou de signature, les métadonnées `bucketName`, `objectName` et `contentType`, et un identifiant stable de destination et de compte. Prévoir un chemin d’objet stable par clip. Utiliser un bucket privé et les autorisations du projet. La file mobile conserve l’approbation et la session TUS, interroge le serveur pour reprendre à son décalage réel et réessaie avec un délai progressif. La démo traite la file au premier plan, y compris après redémarrage. [Envois reprenables Supabase](https://supabase.com/docs/guides/storage/uploads/resumable-uploads), [protocole TUS](https://tus.io/protocols/resumable-upload)

## Vérifier

```sh
npm run typecheck
npm test
```

Sur Android, vérifier également les cas suivants.

- Après 65 secondes d’enregistrement, déclencher un incident mineur. Vérifier la durée du clip, la dernière scène et la lecture sans piste audio. Répéter après seulement 10 secondes pour vérifier le remplissage partiel.
- Déclencher un incident grave. Refuser l’accord, puis refaire le test avec accord. Vérifier que seul le second incident produit un clip avant d’environ 25 secondes.
- Avec le stockage de test configuré, couper le réseau pendant un transfert puis le rétablir. Relancer l’application et vérifier que le clip local reste lisible et que l’envoi se termine.

## Publier sur GitHub

Créer un dépôt vide sur GitHub, puis exécuter ces commandes depuis le dossier du projet. Si le dépôt local contient déjà un premier commit, passer directement à l’ajout du dépôt distant.

```sh
git add .
git commit -m "Add Witness camera and video module"
git remote add origin https://github.com/VOTRE-COMPTE/witness-camera-video.git
git push -u origin main
```

Si Git demande une identité, renseigner `git config user.name "Votre nom"` et `git config user.email "Votre adresse GitHub"` depuis ce dossier, puis relancer le commit. Pour un dossier copié sans son historique Git, commencer par `git init -b main`.
