// Types qui reprennent exactement les tables de
// backend/supabase/migrations/001_initial_schema.sql et 003_incident_lifecycle.sql (projet mobile).

export type Role = "driver" | "insurer";
export type Gravite = "mineur" | "grave";
export type StatutIncident = "en_attente" | "annule" | "alerte_envoyee" | "clos";
export type StatutTrajet = "en_cours" | "termine" | "interrompu";
export type Camera = "avant" | "arriere";
export type StatutEnvoi = "en_attente" | "en_cours" | "envoye" | "echec";
export type Canal = "SMS" | "tableau_de_bord";
export type Priorite = "normale" | "haute";
export type EnvoyeePar = "telephone" | "serveur";
export type StatutSinistre = "envoye" | "recu" | "traite";

export interface Conducteur {
  id: string;
  nom: string;
  telephone: string;
  numero_urgence: string;
  role: Role;
  created_at: string;
}

export interface Vehicule {
  id: string;
  conducteur_id: string;
  immatriculation: string;
  marque: string | null;
  modele: string | null;
  assureur: string | null;
  numero_police: string | null;
}

export interface Trajet {
  id: string;
  conducteur_id: string;
  debut: string;
  fin: string | null;
  statut: StatutTrajet;
}

export interface Battement {
  id: string;
  trajet_id: string;
  horodatage: string;
  latitude: number | null;
  longitude: number | null;
  vitesse: number | null;
  batterie: number | null;
}

export interface Incident {
  id: string;
  trajet_id: string;
  horodatage: string;
  gravite: Gravite;
  intensite_choc: number | null;
  niveau_sonore: number | null;
  score_urgence: number | null;
  /** 003 : échéance du compte à rebours serveur (accident grave). */
  echeance?: string | null;
  /** 003 : passe à « haute » quand l'IA signale un occupant sans réaction. */
  priorite?: Priorite;
  vitesse_avant?: number | null;
  alerte_envoyee_le?: string | null;
  /** 003 : décision du conducteur sur la déclaration de sinistre. */
  declaration?: "declaree" | "ignoree" | null;
  latitude: number | null;
  longitude: number | null;
  statut: StatutIncident;
}

export interface Clip {
  id: string;
  incident_id: string;
  camera: Camera;
  chemin_stockage: string;
  statut_envoi: StatutEnvoi;
  created_at: string;
}

export interface Alerte {
  id: string;
  incident_id: string;
  destinataire: string;
  canal: Canal;
  priorite: Priorite;
  envoyee_par: EnvoyeePar;
  horodatage: string;
}

export interface Sinistre {
  id: string;
  incident_id: string;
  photos: string[];
  demande_depannage: boolean;
  statut: StatutSinistre;
  created_at: string;
  updated_at: string;
}

/** Un incident avec tout ce qui y est rattaché, prêt à afficher. */
export interface IncidentComplet extends Incident {
  trajet: Trajet | null;
  conducteur: Conducteur | null;
  vehicule: Vehicule | null;
  clips: Clip[];
  alertes: Alerte[];
  sinistre: Sinistre | null;
}
