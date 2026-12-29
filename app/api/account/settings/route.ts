import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { accountSettingsSchema } from "../../../../lib/server/account-settings.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = accountSettingsSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_account_settings" }, { status: 400, headers: noStore });
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    const updates = {
      ...(parsed.data.firstName !== undefined && parsed.data.lastName !== undefined && {
        display_name: `${parsed.data.firstName} ${parsed.data.lastName}`.slice(0, 120),
        full_name: `${parsed.data.firstName} ${parsed.data.lastName}`.slice(0, 160),
      }),
      ...(parsed.data.phone !== undefined && { phone: parsed.data.phone }),
      ...(parsed.data.defaultTown !== undefined && { default_town: parsed.data.defaultTown || null }),
      ...(parsed.data.lowDataMode !== undefined && { low_data_mode: parsed.data.lowDataMode }),
      ...(parsed.data.defaultSubstitutionRule !== undefined && { default_substitution_rule: parsed.data.defaultSubstitutionRule }),
      ...(parsed.data.cutleryDefault !== undefined && { cutlery_default: parsed.data.cutleryDefault }),
      ...(parsed.data.notificationPrefs !== undefined && { notification_prefs: parsed.data.notificationPrefs }),
    };
    const { data, error } = await supabase.from("profiles").update(updates).eq("id", user.id).select("id").maybeSingle();
    if (error) return Response.json({ error: "account_settings_save_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "account_not_found" }, { status: 404, headers: noStore });
    return Response.json({ saved: true }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}
