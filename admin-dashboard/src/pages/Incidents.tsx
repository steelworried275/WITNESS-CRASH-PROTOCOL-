import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { listIncidents } from "../lib/api";
import { dateHeure } from "../lib/format";
import { Badge, Card, Etat, useLoad } from "../components/ui";
import { IncidentMap } from "../components/IncidentMap";
import { exporterRapport } from "./Overview";

export function Incidents() {
  const { data, loading, error, reload } = useLoad(listIncidents);
  const [gravite, setGravite] = useState("");
  const [statut, setStatut] = useState("");
  const [q, setQ] = useState("");
  const [carte, setCarte] = useState(false);

  const filtres = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data ?? []).filter(
      (i) =>
        (!gravite || i.gravite === gravite) &&
        (!statut || i.statut === statut) &&
        (!t ||
          i.conducteur?.nom.toLowerCase().includes(t) ||
          i.vehicule?.immatriculation.toLowerCase().includes(t)),
    );
  }, [data, gravite, statut, q]);

  return (
    <>
      <div className="page-head">
        <h1>Incidents</h1>
        <div className="row">
          <button className="secondary" onClick={() => setCarte((c) => !c)}>
            {carte ? "Masquer la carte" : "Afficher la carte"}
          </button>
          <button className="secondary" onClick={reload}>Actualiser</button>
          <button onClick={() => exporterRapport(filtres)}>Exporter (CSV)</button>
        </div>
      </div>

      <div className="filters">
        <input placeholder="Rechercher conducteur ou immatriculation" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={gravite} onChange={(e) => setGravite(e.target.value)}>
          <option value="">Toutes gravités</option>
          <option value="grave">Grave</option>
          <option value="mineur">Mineur</option>
        </select>
        <select value={statut} onChange={(e) => setStatut(e.target.value)}>
          <option value="">Tous statuts</option>
          <option value="en_attente">En attente</option>
          <option value="alerte_envoyee">Alerte envoyée</option>
          <option value="annule">Annulé</option>
          <option value="clos">Clos</option>
        </select>
      </div>

      {carte && filtres.length > 0 && (
        <Card><IncidentMap incidents={filtres} height={320} /></Card>
      )}

      <Card>
        <Etat loading={loading && !data} error={error} vide={!!data && filtres.length === 0} />
        {filtres.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Date</th><th>Gravité</th><th>Conducteur</th><th>Véhicule</th>
                <th>Score urgence</th><th>Vidéos</th><th>Déclaration</th><th>Statut</th><th></th>
              </tr>
            </thead>
            <tbody>
              {filtres.map((i) => (
                <tr key={i.id}>
                  <td>{dateHeure(i.horodatage)}</td>
                  <td><Badge v={i.gravite} /></td>
                  <td>{i.conducteur?.nom ?? "—"}</td>
                  <td>{i.vehicule ? [i.vehicule.immatriculation, i.vehicule.marque].filter(Boolean).join(" · ") : "—"}</td>
                  <td>{i.score_urgence != null ? i.score_urgence.toFixed(2) : "—"}</td>
                  <td>{i.clips.length}</td>
                  <td>{i.sinistre ? <Badge v={i.sinistre.statut} /> : "—"}</td>
                  <td><Badge v={i.statut} /></td>
                  <td><Link to={`/incidents/${i.id}`}>Détail →</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
