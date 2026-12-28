// @ts-nocheck — Deno Edge Function runtime (Supabase)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Moroccan numbers typed locally (06…, 07…, 05…) → international format required by Twilio. */
function toE164(raw: string): string | null {
  const digits = raw.replace(/[^0-9+]/g, "");
  if (/^\+[0-9]{8,15}$/.test(digits)) return digits;
  if (/^00[0-9]{8,15}$/.test(digits)) return `+${digits.slice(2)}`;
  if (/^0[5-7][0-9]{8}$/.test(digits)) return `+212${digits.slice(1)}`;
  return null;
}

Deno.serve(async (req) => {
  // Security: only the server may send alerts (dead-mans-switch with the database's code, see
  // 004, or an admin test with the service_role key). The app's public key is NOT enough, so
  // nobody can send SMS for someone else's incident. Deploy with JWT verification off.
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const check = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey);
  const { data: fromCron } = await check.rpc("witness_cron_ok", {
    p_secret: req.headers.get("x-witness-cron"),
  });
  const fromService = req.headers.get("Authorization") === `Bearer ${serviceKey}`;
  if (fromCron !== true && !fromService) {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 401 });
  }

  try {
    const { incident_id, envoyee_par = "serveur" } = await req.json();
    if (!incident_id) {
      return new Response(JSON.stringify({ error: "incident_id required" }), { status: 400 });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      serviceKey
    );

    // 1. Load incident + driver + emergency contacts
    const { data: incident, error: incErr } = await supabase
      .from("incidents")
      .select("*, trajets(conducteur_id, conducteurs(nom, contacts_urgence(nom, telephone)))")
      .eq("id", incident_id)
      .single();

    if (incErr || !incident) {
      return new Response(JSON.stringify({ error: "Incident not found" }), { status: 404 });
    }

    // Do not alert if the driver cancelled ("Je vais bien") or if this incident was already alerted
    const { count: alreadySent } = await supabase
      .from("alertes")
      .select("id", { count: "exact", head: true })
      .eq("incident_id", incident_id);
    if (incident.statut === "annule" || (alreadySent ?? 0) > 0) {
      return new Response(JSON.stringify({ skipped: true, statut: incident.statut }), { status: 200 });
    }

    // RG01: priority set by the AI check (escalate_incident in 003)
    const priorite = incident.priorite === "haute" || (incident.score_urgence ?? 0) >= 0.7 ? "haute" : "normale";
    const mapLink =
      incident.latitude && incident.longitude
        ? `https://maps.google.com/?q=${incident.latitude},${incident.longitude}`
        : "Position indisponible";

    const driverName = incident.trajets?.conducteurs?.nom ?? "Conducteur";
    const contacts = incident.trajets?.conducteurs?.contacts_urgence ?? [];

    // 2. Twilio config (optional until secrets are configured)
    const sid = Deno.env.get("TWILIO_ACCOUNT_SID");
    const token = Deno.env.get("TWILIO_AUTH_TOKEN");
    const from = Deno.env.get("TWILIO_PHONE_NUMBER");

    for (const contact of contacts) {
      const body = `[WITNESS - Priorite ${priorite.toUpperCase()}] Accident grave detecte pour ${driverName}, sans reponse depuis 30 s. Position: ${mapLink}`;
      const to = toE164(String(contact.telephone ?? ""));

      if (sid && token && from && to) {
        const auth = btoa(`${sid}:${token}`);
        await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ To: to, From: from, Body: body }),
        });
      } else {
        console.log("DRY-RUN SMS (no Twilio secrets yet):", contact.telephone, body);
      }

      // 3. Log alert in DB (RG04 / F09)
      await supabase.from("alertes").insert({
        incident_id,
        destinataire: contact.telephone,
        canal: "SMS",
        priorite,
        envoyee_par,
      });
    }

    // 4. Mark incident so it never sends duplicate alerts (already done by claim_due_alerts for the switch)
    await supabase
      .from("incidents")
      .update({ statut: "alerte_envoyee" })
      .eq("id", incident_id)
      .neq("statut", "annule");

    return new Response(JSON.stringify({ ok: true, contacts_notified: contacts.length }), { status: 200 });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500 });
  }
});
