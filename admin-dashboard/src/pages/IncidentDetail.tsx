import { Link, useParams } from "react-router-dom";
import { getIncident, listBattements, updateSinistreStatut } from "../lib/api";
import { dateHeure, libelle, mapsLink } from "../lib/format";
import { Badge, Card, ClipPlayer, Etat, Photo, useLoad } from "../components/ui";
import { IncidentMap } from "../components/IncidentMap";
import type { StatutSinistre } from "../lib/types";
import { useState } from "react";

export function IncidentDetail() {
  const { id = "" } = useParams();
  const { data: inc, loading, error, reload } = useLoad(() => getIncident(id), [id]);
  const parcours = useLoad(
    () => (inc?.trajet_id ? listBattements(inc.trajet_id) : Promise.resolve([])),
    [inc?.trajet_id],
  );
  const [msg, setMsg] = useState<string | null>(null);

  if (!inc) return <Etat loading={loading} error={error ?? (!loading ? "Incident introuvable" : null)} />;

  async function changerStatut(s: StatutSinistre) {
    if (!inc?.sinistre) return;
    setMsg(null);
    try {
      await updateSinistreStatut(inc.sinistre.id, s);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  const gmaps = mapsLink(inc.latitude, inc.longitude);
  const dernier = parcours.data?.at(-1);

  return (
    <>
      <p><Link to="/incidents">← Retour aux incidents</Link></p>
      <div className="page-head">
        <h1>
          Incident <Badge v={inc.gravite} /> <Badge v={inc.statut} />
          {inc.priorite === "haute" && <> <Badge v="haute" /></>}
        </h1>
        <span className="muted">{dateHeure(inc.horodatage)}</span>
      </div>

      <div className="grid-2">
        <Card title="Position et parcours">
          <IncidentMap incidents={[inc]} parcours={parcours.data ?? []} />
          <p className="muted small">
            Point rouge/orange : lieu de l'incident. Ligne bleue : positions envoyées toutes les 30 s
            pendant le trajet.
            {gmaps && <> · <a href={gmaps} target="_blank" rel="noreferrer">Ouvrir dans Google Maps</a></>}
          </p>
          {dernier && (
            <p className="small">
              Dernier battement : {dateHeure(dernier.horodatage)} · batterie {dernier.batterie ?? "?"} % ·
              vitesse {dernier.vitesse ?? "?"} km/h
            </p>
          )}
        </Card>

        <Card title="Informations">
          <dl className="dl">
            <dt>Conducteur</dt><dd>{inc.conducteur?.nom ?? "—"}</dd>
            <dt>Téléphone</dt><dd>{inc.conducteur?.telephone ?? "—"}</dd>
            <dt>Véhicule</dt>
            <dd>{inc.vehicule ? [inc.vehicule.marque, inc.vehicule.modele, inc.vehicule.immatriculation].filter(Boolean).join(" · ") : "—"}</dd>
            <dt>Assureur</dt><dd>{inc.vehicule?.assureur ?? "—"}</dd>
            <dt>N° de police</dt><dd>{inc.vehicule?.numero_police ?? "—"}</dd>
            <dt>Intensité du choc</dt><dd>{inc.intensite_choc ?? "—"}</dd>
            <dt>Vitesse avant le choc</dt><dd>{inc.vitesse_avant != null ? `${Math.round(inc.vitesse_avant)} km/h` : "—"}</dd>
            <dt>Niveau sonore (micro)</dt>
            <dd>{inc.niveau_sonore != null ? `${inc.niveau_sonore} ${inc.niveau_sonore <= 0 ? "dBFS" : "dB"}` : "—"}</dd>
            <dt>Score d'urgence (IA)</dt><dd>{inc.score_urgence != null ? inc.score_urgence.toFixed(2) : "—"}</dd>
            <dt>Alerte envoyée</dt><dd>{inc.alerte_envoyee_le ? dateHeure(inc.alerte_envoyee_le) : "—"}</dd>
            <dt>Décision du conducteur</dt><dd>{inc.declaration ? libelle(inc.declaration) : "—"}</dd>
            <dt>Trajet</dt>
            <dd>{inc.trajet ? `${dateHeure(inc.trajet.debut)} → ${dateHeure(inc.trajet.fin)} (${libelle(inc.trajet.statut)})` : "—"}</dd>
          </dl>
        </Card>
      </div>

      <Card title={`Vidéos (${inc.clips.length})`}>
        {inc.clips.length === 0 && <p className="muted">Aucun clip enregistré pour cet incident.</p>}
        <div className="clips">
          {inc.clips.map((c) => <ClipPlayer key={c.id} clip={c} />)}
        </div>
      </Card>

      <div className="grid-2">
        <Card title="Déclaration de sinistre">
          {!inc.sinistre ? (
            <p className="muted">Aucune déclaration pour cet incident.</p>
          ) : (
            <>
              <p>
                Statut : <Badge v={inc.sinistre.statut} />{" "}
                {inc.sinistre.demande_depannage && <span className="badge danger">Dépanneuse demandée</span>}
              </p>
              <p className="muted small">Reçue le {dateHeure(inc.sinistre.created_at)} · mise à jour {dateHeure(inc.sinistre.updated_at)}</p>
              <div className="photos">
                {inc.sinistre.photos.length === 0 && <p className="muted">Pas de photo.</p>}
                {inc.sinistre.photos.map((p) => <Photo key={p} path={p} />)}
              </div>
              <div className="row">
                <button className="secondary" disabled={inc.sinistre.statut === "recu"} onClick={() => changerStatut("recu")}>Marquer reçue</button>
                <button disabled={inc.sinistre.statut === "traite"} onClick={() => changerStatut("traite")}>Marquer traitée</button>
              </div>
              {msg && <p className="error">{msg}</p>}
            </>
          )}
        </Card>

        <Card title={`Alertes (${inc.alertes.length})`}>
          {inc.alertes.length === 0 && <p className="muted">Aucune alerte envoyée.</p>}
          <ul className="list">
            {inc.alertes.map((a) => (
              <li key={a.id}>
                <span>{libelle(a.canal)} → {a.destinataire}</span>
                <Badge v={a.priorite} />
                <span className="muted">par {libelle(a.envoyee_par)} · {dateHeure(a.horodatage)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
