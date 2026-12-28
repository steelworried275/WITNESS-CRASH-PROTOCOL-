// @ts-nocheck — Deno Edge Function runtime (Supabase)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async () => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);

  // RG05 & RG06: Only severe pending incidents can trigger the dead-man's switch
  const { data: pending, error } = await supabase
    .from("incidents")
    .select("id, trajet_id, horodatage")
    .eq("gravite", "grave")
    .eq("statut", "en_attente");

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  const twoMinutesAgo = Date.now() - 2 * 60 * 1000;
  const triggered: string[] = [];

  for (const inc of pending ?? []) {
    const { data: lastBeat } = await supabase
      .from("battements")
      .select("horodatage")
      .eq("trajet_id", inc.trajet_id)
      .order("horodatage", { ascending: false })
      .limit(1)
      .maybeSingle();

    const lastSeen = lastBeat
      ? new Date(lastBeat.horodatage).getTime()
      : new Date(inc.horodatage).getTime();

    if (lastSeen <= twoMinutesAgo) {
      await fetch(`${supabaseUrl}/functions/v1/send-alert`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ incident_id: inc.id, envoyee_par: "serveur" }),
      });
      triggered.push(inc.id);
    }
  }

  return new Response(JSON.stringify({ checked: pending?.length ?? 0, triggered }), { status: 200 });
});
