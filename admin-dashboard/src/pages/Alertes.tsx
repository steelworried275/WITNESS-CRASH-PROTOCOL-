import { Link } from "react-router-dom";
import { listIncidents } from "../lib/api";
import { dateHeure } from "../lib/format";
import { Badge, Card, Etat, useLoad } from "../components/ui";
import { libelle } from "../lib/format";

export function Alertes() {
  const { data, loading, error, reload } = useLoad(listIncidents);
  const alertes = (data ?? [])
    .flatMap((i) => i.alertes.map((a) => ({ ...a, incident: i })))
    .sort((a, b) => b.horodatage.localeCompare(a.horodatage));

  return (
    <>
      <div className="page-head">
        <h1>Alertes d'urgence</h1>
        <button className="secondary" onClick={reload}>Actualiser</button>
      </div>
      <p className="muted">
        « Serveur » = alerte envoyée par l'interrupteur de l'homme mort (téléphone silencieux plus de
        2 minutes après un accident grave).
      </p>
      <Card>
        <Etat loading={loading && !data} error={error} vide={!!data && alertes.length === 0} />
        {alertes.length > 0 && (
          <table>
            <thead>
              <tr><th>Date</th><th>Canal</th><th>Destinataire</th><th>Priorité</th><th>Envoyée par</th><th>Conducteur</th><th>Incident</th></tr>
            </thead>
            <tbody>
              {alertes.map((a) => (
                <tr key={a.id}>
                  <td>{dateHeure(a.horodatage)}</td>
                  <td>{libelle(a.canal)}</td>
                  <td>{a.destinataire}</td>
                  <td><Badge v={a.priorite} /></td>
                  <td>{libelle(a.envoyee_par)}</td>
                  <td>{a.incident.conducteur?.nom ?? "—"}</td>
                  <td><Link to={`/incidents/${a.incident_id}`}><Badge v={a.incident.gravite} /> Voir</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
