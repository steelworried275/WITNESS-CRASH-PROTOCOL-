import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { Overview } from "./pages/Overview";
import { Incidents } from "./pages/Incidents";
import { IncidentDetail } from "./pages/IncidentDetail";
import { Declarations } from "./pages/Declarations";
import { Alertes } from "./pages/Alertes";
import { Permissions } from "./pages/Permissions";

function Routeur() {
  const { loading, isInsurer } = useAuth();
  if (loading) return <p className="center muted">Chargement…</p>;
  // Pas connecté, ou connecté sans le rôle assureur : écran de connexion / refus.
  if (!isInsurer) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Overview />} />
        <Route path="incidents" element={<Incidents />} />
        <Route path="incidents/:id" element={<IncidentDetail />} />
        <Route path="declarations" element={<Declarations />} />
        <Route path="alertes" element={<Alertes />} />
        <Route path="permissions" element={<Permissions />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routeur />
      </AuthProvider>
    </BrowserRouter>
  );
}
