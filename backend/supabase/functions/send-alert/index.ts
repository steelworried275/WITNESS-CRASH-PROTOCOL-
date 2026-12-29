// @ts-nocheck — Deno Edge Function runtime (Supabase)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendTwilioSms } from "./delivery.ts";

Deno.serve(async (req) => {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, key);
  const { data: fromCron } = await supabase.rpc("witness_cron_ok", {
    p_secret: req.headers.get("x-witness-cron"),
  });
  if (fromCron !== true && req.headers.get("Authorization") !== 'Bearer ' + key) {
    return Response.json({ error: "Forbidden" }, { status: 401 });
  }

  try {
    const { incident_id: id } = await req.json();
    if (!id) return Response.json({ error: "incident_id required" }, { status: 400 });

    const { data: job, error } = await supabase.rpc("reserve_alert_sms", { p_id: id });
    if (error) throw error;
    if (!job) return Response.json({ status: "skipped" });

    const sid = Deno.env.get("TWILIO_ACCOUNT_SID");
    const token = Deno.env.get("TWILIO_AUTH_TOKEN");
    const from = Deno.env.get("TWILIO_PHONE_NUMBER");
    const config = sid && token && from ? { sid, token, from } : undefined;
    const mapLink = job.latitude !== null && job.longitude !== null
      ? 'https://maps.google.com/?q=' + job.latitude + ',' + job.longitude : "Position indisponible";
    const body = '[WITNESS] Accident grave detecte pour ' + job.driver + '. Position: ' + mapLink
      + '. Appelez cette personne ou les secours.';

    const pending = job.recipients.filter(number => !job.confirmed.includes(number));
    const outcomes = await Promise.all(pending.map(async (number) => {
      // Une confirmation SIM peut arriver après la réservation de la tâche.
      const { data: existing, error: readError } = await supabase.from("alertes")
        .select("id").eq("incident_id", id).eq("destinataire", number).eq("sms_confirmed", true).maybeSingle();
      if (readError) throw readError;
      if (existing) return false;
      const outcome = await sendTwilioSms(config, number, body);
      if ('retry' in outcome) return outcome.retry;
      const { error: writeError } = await supabase.rpc("record_alert_sms", {
        p_id: id, p_attempt: job.attempt, p_number: number, p_sid: outcome.sid,
      });
      if (writeError) throw writeError;
      return false;
    }));

    const { data: status, error: finishError } = await supabase.rpc("finish_alert_sms", {
      p_id: id, p_attempt: job.attempt, p_recipients: job.recipients, p_retry: outcomes.some(Boolean),
    });
    if (finishError) throw finishError;
    return Response.json({ status });
  } catch {
    return Response.json({ error: "SMS dispatch could not be completed" }, { status: 500 });
  }
});
