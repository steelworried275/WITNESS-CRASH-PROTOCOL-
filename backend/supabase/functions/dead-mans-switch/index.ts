// @ts-nocheck — Deno Edge Function runtime (Supabase)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Called every 5 seconds by pg_cron (see migrations/004_schedule.sql).
// RG04 / RG05: the server owns the 30 s countdown. When a severe incident's deadline passes
// without "Je vais bien", the server alerts the contacts itself, even if the phone is destroyed.
// RG06: a silence without an accident report never triggers an emergency alert.
// Deploy with JWT verification off (--no-verify-jwt): the code below does the check itself.
Deno.serve(async (req) => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);

  // Only the scheduled job may run the switch: its code is generated and kept by the database (004).
  const cronSecret = req.headers.get("x-witness-cron");
  const { data: fromCron } = await supabase.rpc("witness_cron_ok", { p_secret: cronSecret });
  if (fromCron !== true) {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 401 });
  }

  // Severe incidents whose deadline has passed, marked "alerte_envoyee" atomically (003).
  const { data: due, error } = await supabase.rpc("claim_due_alerts");

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  const triggered: string[] = [];

  for (const inc of due ?? []) {
    await fetch(`${supabaseUrl}/functions/v1/send-alert`, {
      method: "POST",
      headers: {
        "x-witness-cron": cronSecret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ incident_id: inc.incident_id, envoyee_par: "serveur" }),
    });
    triggered.push(inc.incident_id);
  }

  return new Response(JSON.stringify({ checked: due?.length ?? 0, triggered }), { status: 200 });
});
