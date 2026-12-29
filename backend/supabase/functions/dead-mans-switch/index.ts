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

  const { data: due, error } = await supabase.rpc("due_alert_sms");

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  const results = await Promise.allSettled((due ?? []).map(async (inc) => {
    const response = await fetch(`${supabaseUrl}/functions/v1/send-alert`, {
      method: "POST",
      headers: {
        "x-witness-cron": cronSecret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ incident_id: inc.incident_id }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`Dispatch HTTP ${response.status}`);
    return { id: inc.incident_id, ...await response.json() };
  }));

  const unavailable = results.filter(result => result.status === 'rejected').length;
  const dispatches = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  return Response.json({ dispatches, unavailable }, { status: unavailable ? 502 : 200 });
});
