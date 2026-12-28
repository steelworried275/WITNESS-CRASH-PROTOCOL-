// @ts-nocheck — Deno Edge Function runtime (Supabase)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (req) => {
  try {
    const { incident_id, envoyee_par = "telephone" } = await req.json();
    if (!incident_id) {
      return new Response(JSON.stringify({ error: "incident_id required" }), { status: 400 });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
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

    // Do not alert if driver already cancelled ("Je vais bien")
    if (incident.statut !== "en_attente") {
      return new Response(JSON.stringify({ skipped: true, statut: incident.statut }), { status: 200 });
    }

    const priorite = (incident.score_urgence ?? 0) >= 0.7 ? "haute" : "normale";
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
      const body = `[WITNESS - Priorite ${priorite.toUpperCase()}] Accident grave detecte pour ${driverName}. Position: ${mapLink}`;

      if (sid && token && from) {
        const auth = btoa(`${sid}:${token}`);
        await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ To: contact.telephone, From: from, Body: body }),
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

    // 4. Mark incident so it never sends duplicate alerts
    await supabase
      .from("incidents")
      .update({ statut: "alerte_envoyee" })
      .eq("id", incident_id);

    return new Response(JSON.stringify({ ok: true, contacts_notified: contacts.length }), { status: 200 });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500 });
  }
});
