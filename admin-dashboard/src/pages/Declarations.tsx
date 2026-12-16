import { useState } from "react";
import { Link } from "react-router-dom";
import { listIncidents, updateSinistreStatut } from "../lib/api";
import { dateHeure, mapsLink, telechargerCsv, libelle } from "../lib/format";
import { Badge, Card, Etat, useLoad } from "../components/ui";
import type { StatutSinistre } from "../lib/types";

export function Declarations() {
  const { data, loading, error, reload } = useLoad(listIncidents);
  const [filtre, setFiltre] = useState<"a_traiter" | "depannage" | "tout">("a_traiter");
  const [msg, setMsg] = useState<string | null>(null);

  const lignes = (data ?? [])
    .filter((i) => i.sinistre)
    .filter((i) =>
      filtre === "tout" ? true
        : filtre === "depannage" ? i.sinistre!.demande_depannage && i.sinistre!.statut !== "traite"
          : i.sinistre!.statut !== "traite",
    );

  async function changer(id: string, s: StatutSinistre) {
    setMsg(null);
    try {
      await updateSinistreStatut(id, s);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  function exporter() {
    telechargerCsv("witness-declarations.csv", [
      ["Reçue le", "Conducteur", "Téléphone", "Immatriculation", "Assureur", "N° police", "Dépannage", "Statut", "Latitude", "Longitude", "Photos"],
      ...lignes.map((i) => [
        dateHeure(i.sinistre!.created_at), i.conducteur?.nom, i.conducteur?.telephone,
        i.vehicule?.immatriculation, i.vehicule?.assureur, i.vehicule?.numero_police,
        i.sinistre!.demande_depannage ? "Oui" : "Non", libelle(i.sinistre!.statut),
        i.latitude, i.longitude, i.sinistre!.photos.length,
      ]),
    ]);
  }

  return (
    <>
      <div className="page-head">
        <h1>Déclarations de sinistre & dépannages</h1>
        <div className="row">
          <button className="secondary" onClick={reload}>Actualiser</button>
          <button onClick={exporter}>Exporter (CSV)</button>
        </div>
      </div>

      <div className="tabs">
        <button className={filtre === "a_traiter" ? "active" : ""} onClick={() => setFiltre("a_traiter")}>À traiter</button>
        <button className={filtre === "depannage" ? "active" : ""} onClick={() => setFiltre("depannage")}>Dépanneuse demandée</button>
        <button className={filtre === "tout" ? "active" : ""} onClick={() => setFiltre("tout")}>Toutes</button>
      </div>
      {msg && <p className="error">{msg}</p>}

      <Card>
        <Etat loading={loading && !data} error={error} vide={!!data && lignes.length === 0} />
        {lignes.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Reçue le</th><th>Conducteur</th><th>Véhicule / police</th><th>Position</th>
                <th>Dépannage</th><th>Statut</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((i) => {
                const s = i.sinistre!;
                const gm = mapsLink(i.latitude, i.longitude);
                return (
                  <tr key={s.id}>
                    <td>{dateHeure(s.created_at)}</td>
                    <td>{i.conducteur?.nom ?? "—"}<br /><small className="muted">{i.conducteur?.telephone}</small></td>
                    <td>{i.vehicule?.immatriculation ?? "—"}<br /><small className="muted">{i.vehicule?.assureur} {i.vehicule?.numero_police}</small></td>
                    <td>{gm ? <a href={gm} target="_blank" rel="noreferrer">Carte</a> : "—"}</td>
                    <td>{s.demande_depannage ? <span className="badge danger">Oui</span> : "Non"}</td>
                    <td><Badge v={s.statut} /></td>
                    <td className="row">
                      <Link to={`/incidents/${i.id}`}>Voir</Link>
                      {s.statut === "envoye" && <button className="small secondary" onClick={() => changer(s.id, "recu")}>Reçue</button>}
                      {s.statut !== "traite" && <button className="small" onClick={() => changer(s.id, "traite")}>Traitée</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
