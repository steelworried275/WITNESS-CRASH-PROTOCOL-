import { useState } from "react";
import { listConducteurs, setRole } from "../lib/api";
import { dateHeure } from "../lib/format";
import { useAuth } from "../auth/AuthProvider";
import { Badge, Card, Etat, useLoad } from "../components/ui";
import type { Role } from "../lib/types";

export function Permissions() {
  const { profile } = useAuth();
  const { data, loading, error, reload } = useLoad(listConducteurs);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState("");

  async function changer(id: string, nom: string, role: Role) {
    const action = role === "insurer" ? "donner l'accès au tableau de bord à" : "retirer l'accès de";
    if (!confirm(`Voulez-vous ${action} ${nom} ?`)) return;
    setMsg(null);
    try {
      await setRole(id, role);
      setMsg({ ok: true, text: `Rôle de ${nom} mis à jour.` });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }

  const liste = (data ?? []).filter((c) => {
    const t = q.trim().toLowerCase();
    return !t || c.nom.toLowerCase().includes(t) || c.telephone.includes(t);
  });

  return (
    <>
      <div className="page-head">
        <h1>Accès & permissions</h1>
        <button className="secondary" onClick={reload}>Actualiser</button>
      </div>

      <Card title="Comment fonctionnent les accès">
        <ul className="explain">
          <li><Badge v="driver" /> voit et modifie uniquement ses propres trajets, incidents, vidéos et déclarations (depuis l'application mobile).</li>
          <li><Badge v="insurer" /> peut se connecter ici, lire tous les incidents, vidéos, alertes et déclarations, et changer le statut des déclarations.</li>
          <li>Ces règles sont appliquées par la base (Row-Level Security), pas seulement par cette page : même avec la clé publique, un conducteur ne peut pas lire les données des autres.</li>
          <li>Les vidéos sont dans un espace de stockage privé : le tableau de bord demande un lien temporaire (1 h) pour chaque lecture.</li>
        </ul>
      </Card>

      {msg && <p className={msg.ok ? "success" : "error"}>{msg.text}</p>}

      <Card title="Comptes">
        <div className="filters">
          <input placeholder="Rechercher par nom ou téléphone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Etat loading={loading && !data} error={error} vide={!!data && liste.length === 0} />
        {liste.length > 0 && (
          <table>
            <thead>
              <tr><th>Nom</th><th>Téléphone</th><th>N° d'urgence</th><th>Inscrit le</th><th>Rôle</th><th></th></tr>
            </thead>
            <tbody>
              {liste.map((c) => (
                <tr key={c.id}>
                  <td>{c.nom}{c.id === profile?.id && <small className="muted"> (vous)</small>}</td>
                  <td>{c.telephone}</td>
                  <td>{c.numero_urgence}</td>
                  <td>{dateHeure(c.created_at)}</td>
                  <td><Badge v={c.role} /></td>
                  <td>
                    {c.id === profile?.id ? null : c.role === "driver" ? (
                      <button className="small secondary" onClick={() => changer(c.id, c.nom, "insurer")}>Donner l'accès</button>
                    ) : (
                      <button className="small danger" onClick={() => changer(c.id, c.nom, "driver")}>Retirer l'accès</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
