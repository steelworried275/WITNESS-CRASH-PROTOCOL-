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

## Installer l’application sur un téléphone (build cloud EAS)

Méthode recommandée pour l’équipe : aucune installation d’Android Studio, et un seul fichier `.apk` que chacun installe sur son téléphone Android.

1. Créer un compte gratuit sur expo.dev, puis depuis le dossier du projet :
   ```sh
   npm ci
   npx eas-cli@latest login
   npm run build:dev
   ```
   Au premier build, EAS propose de créer le projet Expo et une clé de signature Android : accepter. Il ajoute un `projectId` dans `app.json` ; committer ce changement dans une PR.
2. Après 10 à 20 minutes, EAS affiche un lien et un QR code vers le fichier `.apk`. L’ouvrir sur le téléphone et l’installer (autoriser l’installation depuis une source inconnue si Android le demande).
3. Sur l’ordinateur, lancer `npm start`, puis ouvrir Witness sur le téléphone, connecté au même Wi-Fi. Les changements de code arrivent sans nouveau build.

Refaire `npm run build:dev` seulement quand une dépendance native est ajoutée (par exemple Supabase pour la partie 4). `npm run build:preview` produit un `.apk` autonome, sans serveur de développement, pour la démonstration finale.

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

## Capteurs et détection (partie 2)

`src/sensors/index.ts` expose `startSensors(): () => void`. Une seule ligne dans `src/interface/AppShell.tsx` le lance au montage via `useEffect` et utilise la fonction renvoyée pour tout arrêter au démontage. L'autorisation de localisation est demandée **au premier plan uniquement**. Les abonnements GPS et mouvement sont retirés en arrière-plan puis recréés au retour ; une initialisation encore en attente est annulée logiquement, sans abonnement oublié. Après un refus, autoriser la localisation dans les paramètres puis relancer Witness.

`expo-sensors` fournit `DeviceMotion.acceleration` à environ **50 Hz** (20 ms). Sa norme en m/s² est divisée par 9,80665 pour obtenir des g **sans gravité**. Si cette mesure manque, le repli utilise la valeur absolue de `norme(accelerationIncludingGravity) / 9,80665 - 1`, moins précise selon l'orientation. `expo-location` demande une position de haute précision environ toutes les **1 000 ms**, y compris à l'arrêt ; `vitesse km/h = vitesse m/s × 3,6`. Une vitesse inconnue (`null`, négative ou non finie) n'est jamais remplacée par zéro. Les positions de plus de 2 s, de plus de 500 ms dans le futur, sans précision connue ou avec une incertitude supérieure à 35 m sont ignorées.

Le détecteur pur `src/sensors/detector.ts` ne dépend ni d'Expo ni de React Native. Il reçoit des mesures horodatées et attend une confirmation GPS pendant les **3 s suivant le début du choc**, avant d'émettre au maximum un événement. Les constantes commentées en début de fichier regroupent les réglages :

| Règle | Valeur initiale |
| --- | --- |
| Choc modéré / très fort | ≥ 2 g / ≥ 4 g sans gravité |
| Durée minimale au-dessus de 2 g | 60 ms consécutives ; une lacune > 60 ms interrompt le choc |
| Vitesse connue avant le choc | Point GPS strictement antérieur de 1,5 s maximum ; sans ce point, rien n'est émis |
| Accident grave | Pic ≥ 4 g, vitesse avant ≥ 30 km/h, puis vitesse < 5 km/h dans les 3 s |
| Accident mineur avec ralentissement | Choc ≥ 2 g puis baisse d'au moins 5 km/h **et** 25 % dans les 3 s, sans satisfaire la règle grave |
| Exception à basse vitesse | Vitesse avant de 3 à 20 km/h, vitesse après ≤ 20 km/h, pic de 2 à moins de 4 g, durée ≥ 120 ms, point GPS après le choc ; pas de ralentissement minimum imposé |
| Grave sans GPS après le choc | Pic ≥ 6 g et vitesse avant ≥ 30 km/h, même si le GPS ne répond plus (téléphone projeté) ; le compte à rebours permet d'annuler |
| Choc à l'arrêt (vitesse avant < 3 km/h) | Pic ≥ 3 g pendant ≥ 100 ms : accident **mineur**, toujours soumis à la confirmation du conducteur (véhicule percuté à un feu rouge) |
| Anti-doublon | 30 s après la confirmation ; ce délai est conservé lors d'une pause de l'application |

Les échantillons non finis, négatifs ou désordonnés sont rejetés. Un trou GPS ne vaut pas un arrêt ; seul un choc d'au moins 6 g à vitesse de route est retenu sans confirmation GPS. Un freinage sans choc, un pic très bref et un choc à vitesse élevée sans ralentissement ne déclenchent rien. Le détecteur transmet `severity`, `detectedAt` (instant du choc, Unix ms), `peakG`, `speedBeforeKmh` et la position disponible au canal **existant** `detection.collision`. La vitesse normalisée passe dans `detection.speed` environ une fois par seconde, même sans trajet actif. L'interface existante décide du trajet et ne réagit aux collisions que pendant celui-ci. Aucun contrat partagé, écran ou code vidéo n'est modifié, hormis la ligne de démarrage. Aucun accès au microphone ni aucune autorisation de localisation en arrière-plan n'est ajouté ; `app.json` conserve notamment le blocage de `RECORD_AUDIO`. Les permissions de localisation au premier plan viennent du manifeste natif d'`expo-location`.

### Tests et validation Android

```sh
npm run typecheck
npm test
node --experimental-strip-types --test test/sensors.test.mts test/sensors-session.test.mts
npx expo export --platform android
```

Les traces synthétiques dans `test/sensors.test.mts` couvrent accident grave à 50 km/h, choc mineur à 15 km/h, cas à basse vitesse, nid-de-poule, téléphone tombé à l'arrêt/en mouvement, choc à l'arrêt, accident grave avec perte du GPS, freinage, bruit, délai de 3 s, GPS absent/invalide et anti-doublon. `test/sensors-session.test.mts` vérifie les permissions, les erreurs natives, l'arrière-plan, les initialisations tardives, le nettoyage et les canaux partagés, sans matériel natif.

Après installation des dépendances, **reconstruire le build de développement Android** (`npm run android -- --device`) pour inclure les deux modules natifs ; Expo Go ne convient pas à ce projet. Vérifier sur téléphone le refus puis l'accord de localisation précise, la vitesse réelle et ses unités, la disponibilité du mouvement à environ 50 Hz, le montage/démontage, la mise en arrière-plan et le retour. Rejouer des données contrôlées pour les incidents ; les boutons du mode démonstration de l'interface contournent le détecteur et ne valident pas ses seuils. Couper le GPS et vérifier l'absence d'arrêt fictif. Désactiver le GPS simulé de l'interface lors des essais GPS réels pour éviter deux sources de vitesse.

**Limites : ces seuils sont provisoires et doivent être réglés avec des essais réels sur Android, téléphone fixé dans un support.** Aucun essai sur téléphone n'est encore réalisé. Un GPS lent/imprécis, un capteur saturé ou absent, ou un choc plus bref que 60 ms (100 ms à l'arrêt) peuvent empêcher une détection. À l'arrêt, un téléphone qui tombe avec un rebond long peut produire une fausse proposition de déclaration, que le conducteur ignore d'un geste. Le repli par soustraction de la gravité est une approximation. L'exception à basse vitesse peut confondre un cahot prolongé ou une manipulation du téléphone avec un accident : des traces identiques de mouvement et de GPS ne permettent pas de les distinguer. Les tests synthétiques ne prouvent donc pas l'absence de faux positifs/faux négatifs en conduite. Le traitement reste limité au premier plan, avec jusqu'à environ 3 s de confirmation. La partie 2 n'envoie elle-même aucune alerte ni déclaration.

Pour cette partie, travailler sur `sensors/detection`, ouvrir une PR vers `main` et attendre **l'approbation d'un coéquipier** avant toute fusion. La branche dépend de la PR #1 (`mobile/interface`) tant qu'elle n'est pas fusionnée.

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
- **Partie 4, backend :** `src/backend` implémente `IncidentApi` avec Supabase (`SupabaseIncidentApi`). L’application l’utilise automatiquement dès que `EXPO_PUBLIC_SUPABASE_URL` et `EXPO_PUBLIC_SUPABASE_ANON_KEY` sont renseignées (fichier `.env`, ou variables GitHub Actions pour l’APK) ; sinon elle reste sur `MockIncidentApi`. L’écran de trajet indique « Serveur : connecté » ou « démonstration ». Installation du serveur : `backend/README.md`.
- **Observations de l’IA (facultatif) :** implémenter `ObservationProvider` (`src/shared/observations.ts`), par exemple avec ML Kit, à la place de la simulation.
- **Partie 1, caméra :** l’interface appelle `startRear`, `stop`, `preserveRear` et `captureFront` via `DashcamPreview`, et `queueClip` / `runUploadQueue` après une déclaration. L’écran de test caméra reste accessible depuis le profil (**Outils caméra**).

## Fonctions ajoutées pour suivre le cahier des charges

- **Trajets et battements (F01, F02, F10, F12)** : chaque trajet est enregistré sur le serveur, avec la position, la vitesse et la batterie toutes les 30 secondes.
- **Compte à rebours tenu par le serveur (RG04, RG05)** : l’alerte part du serveur 30 secondes après un accident grave non annulé, même si le téléphone est détruit.
- **Envoi automatique des clips d’un accident grave (F11)**, une fois la vidéo avant capturée ; pour un accident mineur, après confirmation seulement (RG03).
- **Niveau sonore (F04, RG09)** : le micro mesure seulement le volume pendant un trajet ; aucun son n’est conservé ni envoyé. Un bruit fort confirme un choc moyen comme grave, il n’invente jamais d’accident.
- **Reprise après extinction (F15)** : au redémarrage, l’application retrouve l’incident en cours et demande « Vous allez bien ? ».
- **Batterie faible (F16)** : sous 20 %, la vidéo s’arrête et la détection continue.
- **Alerte depuis le téléphone, même sans internet** : à la fin des 30 secondes sans réaction, le téléphone envoie lui-même un SMS aux contacts depuis sa carte SIM (lien vers la position), puis appelle aussitôt le premier contact sur haut-parleur avec un message vocal. Les SMS sont réessayés automatiquement (pas de réseau, mode avion) et suivis jusqu’à l’accusé de réception ; un bouton du profil envoie un SMS de test. Module natif `modules/witness-emergency`. Android interdit aux applications d’appeler seules un numéro d’urgence et d’injecter du son dans un appel : le message vocal sort du haut-parleur et le micro le capte.
- **Vraie IA de l’habitacle (F08)** : ML Kit analyse l’aperçu de la caméra avant pendant environ 3 secondes après un accident grave (visages, yeux ouverts, mouvement), sur le téléphone et sans internet ; aucune image n’est gardée pour cela. Yeux fermés et aucun mouvement : le compte à rebours passe à 10 s (RG01). Sans visage visible, rien n’est conclu. Le réglage « Occupant sans réaction » du mode démonstration force ce résultat.
- **Écran d’incident visible sans déverrouiller** : pendant un incident, l’écran se rallume et s’affiche par-dessus l’écran de verrouillage, avec un grand bouton d’appel dès le compte à rebours.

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
