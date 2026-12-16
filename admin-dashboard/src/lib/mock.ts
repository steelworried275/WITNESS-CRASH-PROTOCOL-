// Données fictives pour le mode démo (aucune donnée réelle, numéros factices).
import type { Battement, Conducteur, IncidentComplet, Vehicule } from "./types";

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();

export const conducteurs: Conducteur[] = [
  { id: "c-assureur", nom: "Assureur Démo", telephone: "+212600000000", numero_urgence: "15", role: "insurer", created_at: ago(9000) },
  { id: "c1", nom: "Yasmine El Idrissi", telephone: "+212600000001", numero_urgence: "15", role: "driver", created_at: ago(8000) },
  { id: "c2", nom: "Omar Benali", telephone: "+212600000002", numero_urgence: "150", role: "driver", created_at: ago(7000) },
  { id: "c3", nom: "Salma Tazi", telephone: "+212600000003", numero_urgence: "15", role: "driver", created_at: ago(6000) },
];

const vehicules: Record<string, Vehicule> = {
  c1: { id: "v1", conducteur_id: "c1", immatriculation: "12345-A-6", marque: "Dacia", modele: "Logan", assureur: "Assurance Démo", numero_police: "POL-0001" },
  c2: { id: "v2", conducteur_id: "c2", immatriculation: "67890-B-1", marque: "Renault", modele: "Clio", assureur: "Assurance Démo", numero_police: "POL-0002" },
  c3: { id: "v3", conducteur_id: "c3", immatriculation: "24680-D-26", marque: "Peugeot", modele: "208", assureur: "Assurance Démo", numero_police: "POL-0003" },
};

function path(trajet: string, lat: number, lng: number, minutesAgo: number): Battement[] {
  return Array.from({ length: 12 }, (_, k) => ({
    id: `${trajet}-b${k}`,
    trajet_id: trajet,
    horodatage: ago(minutesAgo + (11 - k) * 0.5),
    latitude: lat - (11 - k) * 0.0012,
    longitude: lng - (11 - k) * 0.0016,
    vitesse: k === 11 ? 0 : 45 + (k % 3) * 8,
    batterie: 80 - k,
  }));
}

export const battements: Battement[] = [
  ...path("t1", 33.5731, -7.5898, 25),
  ...path("t2", 34.0209, -6.8416, 180),
  ...path("t3", 33.5899, -7.6039, 1500),
];

function make(
  id: string, c: string, trajet: string, lat: number, lng: number, minutesAgo: number,
  extra: Partial<IncidentComplet>,
): IncidentComplet {
  const conducteur = conducteurs.find((x) => x.id === c)!;
  return {
    id, trajet_id: trajet, horodatage: ago(minutesAgo), gravite: "mineur",
    intensite_choc: 2.1, niveau_sonore: 78, score_urgence: 0.2,
    latitude: lat, longitude: lng, statut: "en_attente",
    trajet: { id: trajet, conducteur_id: c, debut: ago(minutesAgo + 7), fin: null, statut: "interrompu" },
    conducteur, vehicule: vehicules[c],
    clips: [
      { id: `${id}-k1`, incident_id: id, camera: "arriere", chemin_stockage: `${c}/${id}/arriere.mp4`, statut_envoi: "envoye", created_at: ago(minutesAgo) },
    ],
    alertes: [], sinistre: null,
    ...extra,
  };
}

export const incidents: IncidentComplet[] = [
  make("i1", "c1", "t1", 33.5731, -7.5898, 25, {
    gravite: "grave", intensite_choc: 6.8, niveau_sonore: 104, score_urgence: 0.86, statut: "alerte_envoyee",
    clips: [
      { id: "i1-k1", incident_id: "i1", camera: "arriere", chemin_stockage: "c1/i1/arriere.mp4", statut_envoi: "envoye", created_at: ago(25) },
      { id: "i1-k2", incident_id: "i1", camera: "avant", chemin_stockage: "c1/i1/avant.mp4", statut_envoi: "en_cours", created_at: ago(24) },
    ],
    alertes: [
      { id: "a1", incident_id: "i1", destinataire: "+212600000099", canal: "SMS", priorite: "haute", envoyee_par: "serveur", horodatage: ago(23) },
      { id: "a2", incident_id: "i1", destinataire: "tableau_de_bord", canal: "tableau_de_bord", priorite: "haute", envoyee_par: "serveur", horodatage: ago(23) },
    ],
  }),
  make("i2", "c2", "t2", 34.0209, -6.8416, 180, {
    sinistre: { id: "s2", incident_id: "i2", photos: [], demande_depannage: true, statut: "envoye", created_at: ago(175), updated_at: ago(175) },
  }),
  make("i3", "c3", "t3", 33.5899, -7.6039, 1500, {
    statut: "clos",
    sinistre: { id: "s3", incident_id: "i3", photos: [], demande_depannage: false, statut: "traite", created_at: ago(1490), updated_at: ago(1200) },
  }),
  make("i4", "c1", "t1", 33.5651, -7.6012, 3000, {
    gravite: "grave", intensite_choc: 5.2, niveau_sonore: 96, score_urgence: 0.35, statut: "annule",
  }),
];
