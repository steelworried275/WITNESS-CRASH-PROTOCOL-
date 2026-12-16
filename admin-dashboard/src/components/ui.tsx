import { useEffect, useState, type ReactNode } from "react";
import { libelle } from "../lib/format";
import { mediaUrl } from "../lib/api";
import type { Clip } from "../lib/types";

const TON: Record<string, string> = {
  grave: "danger", haute: "danger", echec: "danger", alerte_envoyee: "danger",
  mineur: "warning", en_attente: "warning", envoye: "info", en_cours: "info",
  recu: "info", traite: "ok", clos: "ok", annule: "muted", normale: "muted",
  insurer: "info", driver: "muted",
};

export function Badge({ v }: { v: string }) {
  return <span className={`badge ${TON[v] ?? "muted"}`}>{libelle(v)}</span>;
}

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Etat({ loading, error, vide }: { loading?: boolean; error?: string | null; vide?: boolean }) {
  if (loading) return <p className="muted">Chargement…</p>;
  if (error) return <p className="error">Erreur : {error}</p>;
  if (vide) return <p className="muted">Aucune donnée pour le moment.</p>;
  return null;
}

/** Charge des données une fois, avec état de chargement et d'erreur. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn()
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, loading, error, reload: () => setN((x) => x + 1) };
}

/** Lecteur vidéo d'un clip stocké dans le bucket privé incident-media. */
export function ClipPlayer({ clip }: { clip: Clip }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (clip.statut_envoi !== "envoye") return setUrl(null);
    mediaUrl(clip.chemin_stockage).then(setUrl);
  }, [clip]);
  return (
    <div className="clip">
      <div className="clip-head">
        <strong>{libelle(clip.camera)}</strong> <Badge v={clip.statut_envoi} />
      </div>
      {url ? (
        <video src={url} controls preload="metadata" />
      ) : (
        <div className="video-placeholder">
          {url === undefined
            ? "Chargement…"
            : clip.statut_envoi !== "envoye"
              ? "Vidéo pas encore reçue (envoi depuis le téléphone)"
              : "Vidéo indisponible (mode démo ou fichier absent)"}
        </div>
      )}
      <small className="muted">{clip.chemin_stockage}</small>
    </div>
  );
}

export function Photo({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    mediaUrl(path).then(setUrl);
  }, [path]);
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      <img className="photo" src={url} alt="Photo des dégâts" />
    </a>
  ) : (
    <div className="photo video-placeholder">Photo</div>
  );
}
