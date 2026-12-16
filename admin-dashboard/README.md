# WITNESS · Tableau de bord web (assureur / dépanneur)

Application web React (Vite + TypeScript) qui lit la base Supabase du projet mobile
(`backend/supabase/migrations/001_initial_schema.sql`).
Aucune nouvelle table : elle réutilise `incidents`, `clips`, `alertes`, `sinistres`, `battements`,
`trajets`, `conducteurs`, `vehicules` et les règles RLS existantes. Cahier des charges : **F13, F14, F17**.

## Pages

| Page | Contenu |
|---|---|
| Vue d'ensemble | Chiffres clés, carte de tous les incidents, derniers incidents, statistiques, export CSV du rapport |
| Incidents | Liste filtrable (gravité, statut, recherche), carte, export CSV |
| Détail d'un incident | Carte avec le lieu + parcours GPS (battements), vidéos avant/arrière, infos conducteur/véhicule/assurance, alertes, déclaration (changer le statut) |
| Déclarations & dépannages | Déclarations de sinistre à traiter, demandes de dépanneuse, passage en « Reçue » / « Traitée » |
| Alertes | Toutes les alertes SMS / tableau de bord, envoyées par le téléphone ou par le serveur (homme mort) |
| Accès & permissions | Liste des comptes et de leur rôle, donner / retirer l'accès au tableau de bord |

## Lancer le projet

Prérequis : Node.js 22 ou plus (`node -v` pour vérifier).

```powershell
cd "C:\Users\Rachida BELMINE\Desktop\WITNESS Admistration"
npm install
npm run dev
```

Le navigateur s'ouvre sur http://localhost:5173. Sans configuration, le site démarre en
**mode démo** (données fictives) : pratique pour voir l'interface ou pour la soutenance.

### Brancher la vraie base Supabase

1. Copier `.env.example` en `.env.local` (même dossier).
2. Dans Supabase > *Project Settings* > *API*, copier **Project URL** et la clé **anon public**
   dans `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY`.
   Ne jamais mettre la clé `service_role` : tout ce qui commence par `VITE_` est visible dans le navigateur.
3. Dans Supabase > *SQL Editor*, exécuter `backend/supabase/migrations/002_dashboard_permissions.sql` (à la racine du dépôt)
   (protection des rôles + fonction pour la page Permissions).
4. Créer le premier compte assureur : *Authentication* > *Users* > *Add user*, puis exécuter
   l'`INSERT` indiqué à la fin de `002_dashboard_permissions.sql` avec son UID.
5. Relancer `npm run dev` et se connecter avec cet email / mot de passe.

Seuls les comptes dont `conducteurs.role = 'insurer'` peuvent entrer. Les autres voient « Accès refusé »,
et la base refuse de toute façon de leur renvoyer les données des autres (RLS).

### Autres commandes

- `npm run build` : vérifie le code TypeScript et produit la version finale dans `dist/`.
- `npm run preview` : sert la version de `dist/` pour la tester.

## Organisation du code

```
src/
  lib/types.ts        types = colonnes des tables Supabase
  lib/supabase.ts     client Supabase (clé anon) + détection du mode démo
  lib/api.ts          toutes les requêtes (incidents, vidéos signées, déclarations, rôles)
  lib/mock.ts         données fictives du mode démo
  auth/AuthProvider   connexion, profil, vérification du rôle assureur
  components/         carte Leaflet (OpenStreetMap), lecteur vidéo, badges, menu
  pages/              une page par écran
../backend/supabase/migrations/002_dashboard_permissions.sql
```

Les vidéos sont dans le bucket privé `incident-media` (chemin `<user_id>/<incident_id>/<camera>.mp4`) :
le tableau de bord demande un lien signé valable 1 h pour chaque lecture.
