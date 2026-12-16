import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { isDemo } from "../lib/supabase";

const LIENS = [
  { to: "/", label: "Vue d'ensemble", end: true },
  { to: "/incidents", label: "Incidents" },
  { to: "/declarations", label: "Déclarations & dépannages" },
  { to: "/alertes", label: "Alertes" },
  { to: "/permissions", label: "Accès & permissions" },
];

export function Layout() {
  const { profile, signOut } = useAuth();
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="logo">W</span>
          <div>
            <strong>WITNESS</strong>
            <small>Administration</small>
          </div>
        </div>
        <nav>
          {LIENS.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="user">
          <small className="muted">Connecté</small>
          <strong>{profile?.nom}</strong>
          <button className="link" onClick={signOut}>
            Se déconnecter
          </button>
        </div>
      </aside>
      <main className="content">
        {isDemo && (
          <div className="demo-banner">
            Mode démo : données fictives. Renseignez <code>.env.local</code> pour vous connecter à Supabase.
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
