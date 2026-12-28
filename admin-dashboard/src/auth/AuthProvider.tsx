import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { isDemo, supabase } from "../lib/supabase";
import { getProfile } from "../lib/api";
import type { Conducteur } from "../lib/types";

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: Conducteur | null;
  /** Vrai seulement si conducteurs.role = 'insurer' (règle RLS is_insurer()). */
  isInsurer: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Conducteur | null>(null);
  const [demoOut, setDemoOut] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (isDemo || !supabase) {
      getProfile("demo").then((p) => {
        setProfile(p);
        setLoading(false);
      });
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (isDemo || !ready) return;
    if (!session) {
      setProfile(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    getProfile(session.user.id)
      .then(setProfile)
      .catch(() => setProfile(null))
      .finally(() => setLoading(false));
  }, [ready, session]);

  const value: AuthState = {
    loading,
    session,
    profile: isDemo && demoOut ? null : profile,
    isInsurer: (isDemo ? !demoOut : true) && profile?.role === "insurer",
    async signIn(email, password) {
      if (isDemo || !supabase) {
        setDemoOut(false);
        return;
      }
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message === "Invalid login credentials"
        ? "Email ou mot de passe incorrect"
        : error.message);
    },
    async signOut() {
      if (isDemo || !supabase) {
        setDemoOut(true);
        return;
      }
      await supabase.auth.signOut();
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth hors de AuthProvider");
  return v;
}
