// Toutes les lectures / écritures du tableau de bord passent par ce fichier.
// En mode démo, les mêmes fonctions renvoient des données fictives (mock.ts).

import { isDemo, MEDIA_BUCKET, supabase } from "./supabase";
import * as mock from "./mock";
import type {
  Alerte,
  Battement,
  Conducteur,
  IncidentComplet,
  Role,
  StatutSinistre,
} from "./types";

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré");
  return supabase;
}

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

/** PostgREST renvoie un objet ou un tableau selon la relation : on normalise. */
function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

const INCIDENT_SELECT = `
  *,
  trajets (
    id, conducteur_id, debut, fin, statut,
    conducteurs ( id, nom, telephone, numero_urgence, role, created_at,
      vehicules ( id, conducteur_id, immatriculation, marque, modele, assureur, numero_police ) )
  ),
  clips ( * ),
  alertes ( * ),
  sinistres ( * )
`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toIncidentComplet(row: any): IncidentComplet {
  const trajetRow = one(row.trajets);
  const conducteurRow = trajetRow ? one(trajetRow.conducteurs) : null;
  const vehicule = conducteurRow ? one(conducteurRow.vehicules) : null;
  const { trajets: _t, clips, alertes, sinistres, ...incident } = row;
  let trajet = null;
  if (trajetRow) {
    const { conducteurs: _c, ...t } = trajetRow;
    trajet = t;
  }
  let conducteur = null;
  if (conducteurRow) {
    const { vehicules: _v, ...c } = conducteurRow;
    conducteur = c;
  }
  return {
    ...incident,
    trajet,
    conducteur,
    vehicule,
    clips: clips ?? [],
    alertes: (alertes ?? []).sort((a: Alerte, b: Alerte) =>
      b.horodatage.localeCompare(a.horodatage),
    ),
    sinistre: one(sinistres),
  };
}

export async function listIncidents(): Promise<IncidentComplet[]> {
  if (isDemo) return mock.incidents;
  const data = check(
    await db()
      .from("incidents")
      .select(INCIDENT_SELECT)
      .order("horodatage", { ascending: false }),
  );
  return (data as unknown[]).map(toIncidentComplet);
}

export async function getIncident(id: string): Promise<IncidentComplet | null> {
  if (isDemo) return mock.incidents.find((i) => i.id === id) ?? null;
  const data = check(
    await db().from("incidents").select(INCIDENT_SELECT).eq("id", id).maybeSingle(),
  );
  return data ? toIncidentComplet(data) : null;
}

/** Positions GPS du trajet (battements toutes les 30 s) pour tracer le parcours. */
export async function listBattements(trajetId: string): Promise<Battement[]> {
  if (isDemo) return mock.battements.filter((b) => b.trajet_id === trajetId);
  return check(
    await db()
      .from("battements")
      .select("*")
      .eq("trajet_id", trajetId)
      .order("horodatage", { ascending: true }),
  );
}

/**
 * Le bucket "incident-media" est privé : on demande une URL signée
 * valable 1 heure pour lire une vidéo ou une photo.
 */
export async function mediaUrl(path: string): Promise<string | null> {
  if (/^https?:\/\//.test(path)) return path;
  if (isDemo) return null;
  const clean = path.replace(/^\/+/, "").replace(new RegExp(`^${MEDIA_BUCKET}/`), "");
  const { data, error } = await db().storage.from(MEDIA_BUCKET).createSignedUrl(clean, 3600);
  if (error) return null;
  return data.signedUrl;
}

export async function updateSinistreStatut(id: string, statut: StatutSinistre) {
  if (isDemo) {
    const inc = mock.incidents.find((i) => i.sinistre?.id === id);
    if (inc?.sinistre) {
      inc.sinistre.statut = statut;
      inc.sinistre.updated_at = new Date().toISOString();
    }
    return;
  }
  const data = check(
    await db()
      .from("sinistres")
      .update({ statut, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id"),
  );
  if (!data || (data as unknown[]).length === 0) {
    throw new Error("Modification refusée (droits insuffisants ?)");
  }
}

export async function listConducteurs(): Promise<Conducteur[]> {
  if (isDemo) return mock.conducteurs;
  return check(
    await db().from("conducteurs").select("*").order("created_at", { ascending: false }),
  );
}

/** Nécessite supabase/002_dashboard_permissions.sql (fonction set_conducteur_role). */
export async function setRole(conducteurId: string, role: Role) {
  if (isDemo) {
    const c = mock.conducteurs.find((x) => x.id === conducteurId);
    if (c) c.role = role;
    return;
  }
  const { error } = await db().rpc("set_conducteur_role", {
    target: conducteurId,
    new_role: role,
  });
  if (error) {
    if (/set_conducteur_role/.test(error.message) || error.code === "PGRST202") {
      throw new Error(
        "La fonction set_conducteur_role n'existe pas encore : exécutez supabase/002_dashboard_permissions.sql dans le SQL Editor.",
      );
    }
    throw new Error(error.message);
  }
}

export async function getProfile(userId: string): Promise<Conducteur | null> {
  if (isDemo) return mock.conducteurs.find((c) => c.role === "insurer") ?? null;
  return check(await db().from("conducteurs").select("*").eq("id", userId).maybeSingle());
}
