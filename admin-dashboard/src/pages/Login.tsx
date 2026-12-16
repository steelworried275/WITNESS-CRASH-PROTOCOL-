import { useState, type FormEvent } from "react";
import { useAuth } from "../auth/AuthProvider";
import { isDemo } from "../lib/supabase";

export function Login() {
  const { signIn, session, profile, signOut } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Connecté, mais le compte n'a pas le rôle assureur : accès refusé.
  if (session && profile?.role !== "insurer") {
    return (
      <div className="login">
        <div className="card login-card">
          <h1>Accès refusé</h1>
          <p>
            Le compte <strong>{session.user.email}</strong> n'est pas autorisé à utiliser le tableau de
            bord. Seuls les comptes avec le rôle <em>Assureur / dépanneur</em> y ont accès.
          </p>
          {!profile && (
            <p className="muted">Aucun profil trouvé dans la table conducteurs pour ce compte.</p>
          )}
          <button onClick={signOut}>Se déconnecter</button>
        </div>
      </div>
    );
  }

  return (
    <div className="login">
      <form className="card login-card" onSubmit={submit}>
        <div className="brand">
          <span className="logo">W</span>
          <div>
            <strong>WITNESS</strong>
            <small>Tableau de bord assureur / dépanneur</small>
          </div>
        </div>
        {isDemo ? (
          <p className="muted">Mode démo : aucun mot de passe nécessaire.</p>
        ) : (
          <>
            <label>
              Email
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </label>
            <label>
              Mot de passe
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? "Connexion…" : "Se connecter"}
        </button>
      </form>
    </div>
  );
}
