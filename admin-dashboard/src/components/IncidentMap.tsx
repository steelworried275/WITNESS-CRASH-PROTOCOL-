import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import "leaflet/dist/leaflet.css";
import type { Battement, IncidentComplet } from "../lib/types";
import { dateHeure, libelle } from "../lib/format";

const CASABLANCA: [number, number] = [33.5731, -7.5898];

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  const key = JSON.stringify(points);
  useEffect(() => {
    if (points.length === 1) map.setView(points[0], 14);
    else if (points.length > 1) map.fitBounds(points, { padding: [30, 30] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

/**
 * Carte OpenStreetMap (gratuite, sans clé) avec les incidents
 * et, si fourni, le parcours GPS du trajet (battements).
 */
export function IncidentMap({
  incidents,
  parcours = [],
  height = 360,
}: {
  incidents: IncidentComplet[];
  parcours?: Battement[];
  height?: number;
}) {
  const avecGps = incidents.filter((i) => i.latitude != null && i.longitude != null);
  const ligne = parcours
    .filter((b) => b.latitude != null && b.longitude != null)
    .map((b) => [b.latitude!, b.longitude!] as [number, number]);
  const points = [...avecGps.map((i) => [i.latitude!, i.longitude!] as [number, number]), ...ligne];

  return (
    <MapContainer center={points[0] ?? CASABLANCA} zoom={12} style={{ height }} className="map">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {ligne.length > 1 && <Polyline positions={ligne} pathOptions={{ color: "#2563eb", weight: 4 }} />}
      {avecGps.map((i) => (
        <CircleMarker
          key={i.id}
          center={[i.latitude!, i.longitude!]}
          radius={i.gravite === "grave" ? 11 : 8}
          pathOptions={{
            color: "#fff",
            weight: 2,
            fillColor: i.gravite === "grave" ? "#dc2626" : "#f59e0b",
            fillOpacity: 0.95,
          }}
        >
          <Popup>
            <strong>{libelle(i.gravite)}</strong> · {libelle(i.statut)}
            <br />
            {i.conducteur?.nom ?? "Conducteur inconnu"}
            <br />
            {dateHeure(i.horodatage)}
            <br />
            <Link to={`/incidents/${i.id}`}>Voir le détail</Link>
          </Popup>
        </CircleMarker>
      ))}
      <FitBounds points={points} />
    </MapContainer>
  );
}
