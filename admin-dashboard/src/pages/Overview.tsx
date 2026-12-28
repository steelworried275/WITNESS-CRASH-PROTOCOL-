import { Link } from "react-router-dom";
import { listIncidents } from "../lib/api";
import { dateHeure, depuis, libelle, telechargerCsv } from "../lib/format";
import { Badge, Card, Etat, useLoad } from "../components/ui";
import { IncidentMap } from "../components/IncidentMap";
import type { IncidentComplet } from "../lib/types";

function compte<T extends string>(items: T[]) {
  const r: Record<string, number> = {};
  for (const v of items) r[v] = (r[v] ?? 0) + 1;
  return r;
}

function Barres({ data }: { data: Record<string, number> }) {
  const max = Math.max(1, ...Object.values(data));
  const entries = Object.entries(data);
  if (entries.length === 0) return <p className="muted">—</p>;
  return (
    <div className="bars">
      {entries.map(([k, v]) => (
        <div key={k} className="bar-row">
          <span>{libelle(k)}</span>
          <div className="bar-track">
            <div className="bar" style={{ width: `${(v / max) * 100}%` }} />
          </div>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}

export function exporterRapport(incidents: IncidentComplet[]) {
  telechargerCsv(`witness-rapport-${new Date().toISOString().slice(0, 10)}.csv`, [
    ["Date", "Gravité", "Statut", "Conducteur", "Immatriculation", "Assureur", "Latitude", "Longitude",
      "Intensité choc", "Niveau sonore (dB)", "Score urgence", "Clips", "Alertes", "Sinistre", "Dépannage"],
    ...incidents.map((i) => [
      dateHeure(i.horodatage), libelle(i.gravite), libelle(i.statut), i.conducteur?.nom,
      i.vehicule?.immatriculation, i.vehicule?.assureur, i.latitude, i.longitude,
      i.intensite_choc, i.niveau_sonore, i.score_urgence, i.clips.length, i.alertes.length,
      i.sinistre ? libelle(i.sinistre.statut) : "", i.sinistre?.demande_depannage ? "Oui" : "Non",
    ]),
  ]);
}

export function Overview() {
  const { data, loading, error } = useLoad(listIncidents);
  if (!data) return <Etat loading={loading} error={error} />;

  const graves = data.filter((i) => i.gravite === "grave");
  const sinistres = data.flatMap((i) => (i.sinistre ? [i.sinistre] : []));
  const aTraiter = sinistres.filter((s) => s.statut !== "traite");
  const depannages = sinistres.filter((s) => s.demande_depannage && s.statut !== "traite");
  const alertes = data.flatMap((i) => i.alertes);
  const recents = data.slice(0, 5);

  return (
    <>
      <div className="page-head">
        <h1>Vue d'ensemble</h1>
        <button onClick={() => exporterRapport(data)}>Exporter le rapport (CSV)</button>
      </div>

      <div className="stats">
        <div className="stat"><span>Incidents</span><strong>{data.length}</strong></div>
        <div className="stat danger"><span>Accidents graves</span><strong>{graves.length}</strong></div>
        <div className="stat warning"><span>Déclarations à traiter</span><strong>{aTraiter.length}</strong></div>
        <div className="stat info"><span>Dépannages en attente</span><strong>{depannages.length}</strong></div>
        <div className="stat"><span>Alertes envoyées</span><strong>{alertes.length}</strong></div>
      </div>

      <div className="grid-2">
        <Card title="Carte des incidents">
          <IncidentMap incidents={data} />
        </Card>
        <Card title="Derniers incidents" actions={<Link to="/incidents">Tout voir</Link>}>
          {recents.length === 0 && <p className="muted">Aucun incident.</p>}
          <ul className="list">
            {recents.map((i) => (
              <li key={i.id}>
                <Link to={`/incidents/${i.id}`}>
                  <Badge v={i.gravite} /> {i.conducteur?.nom ?? "—"}
                </Link>
                <span className="muted">{depuis(i.horodatage)}</span>
                <Badge v={i.statut} />
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid-3">
        <Card title="Incidents par statut"><Barres data={compte(data.map((i) => i.statut))} /></Card>
        <Card title="Déclarations par statut"><Barres data={compte(sinistres.map((s) => s.statut))} /></Card>
        <Card title="Alertes : envoyées par"><Barres data={compte(alertes.map((a) => a.envoyee_par))} /></Card>
      </div>
    </>
  );
}
