export function dateHeure(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("fr-FR", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function depuis(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

export const LIBELLES: Record<string, string> = {
  mineur: "Mineur",
  grave: "Grave",
  en_attente: "En attente",
  annule: "Annulé",
  alerte_envoyee: "Alerte envoyée",
  clos: "Clos",
  declaree: "Sinistre déclaré",
  ignoree: "Ignoré par le conducteur",
  envoye: "Envoyé",
  recu: "Reçu",
  traite: "Traité",
  en_cours: "En cours",
  echec: "Échec",
  avant: "Caméra avant (habitacle)",
  arriere: "Caméra arrière (route)",
  haute: "Haute",
  normale: "Normale",
  telephone: "Téléphone",
  serveur: "Serveur",
  SMS: "SMS",
  tableau_de_bord: "Tableau de bord",
  driver: "Conducteur",
  insurer: "Assureur / dépanneur",
};

export const libelle = (v: string) => LIBELLES[v] ?? v;

export function mapsLink(lat: number | null, lng: number | null) {
  return lat != null && lng != null ? `https://maps.google.com/?q=${lat},${lng}` : null;
}

/** Export CSV simple (séparateur ; pour Excel en français). */
export function telechargerCsv(nom: string, lignes: (string | number | null | undefined)[][]) {
  const csv = lignes
    .map((l) => l.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";"))
    .join("\r\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nom;
  a.click();
  URL.revokeObjectURL(a.href);
}
