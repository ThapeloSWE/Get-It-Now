import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getDriverContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const createSchema = z.object({
  orderId: z.string().uuid().nullable().optional(),
  incidentType: z.enum(["no_show", "store_closed", "sos_emergency", "rating_appeal"]),
  notes: z.string().trim().max(2000).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  evidenceUrls: z.array(z.string().url().max(2048)).max(10).optional(),
}).strict();

export async function GET(): Promise<Response> {
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("driver_incident_reports")
      .select("id,order_id,incident_type,notes,latitude,longitude,evidence_urls,status,created_at")
      .eq("driver_id", context.userId).order("created_at", { ascending: false }).limit(100);
    if (error) return Response.json({ error: "incidents_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ incidents: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_incident" }, { status: 400, headers: noStore });
  if (parsed.data.incidentType !== "sos_emergency" && !parsed.data.orderId) {
    return Response.json({ error: "order_required" }, { status: 400, headers: noStore });
  }
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("driver_incident_reports").insert({
      driver_id: context.userId,
      order_id: parsed.data.orderId ?? null,
      incident_type: parsed.data.incidentType,
      notes: parsed.data.notes ?? null,
      latitude: parsed.data.latitude ?? null,
      longitude: parsed.data.longitude ?? null,
      evidence_urls: parsed.data.evidenceUrls ?? [],
    }).select("id,order_id,incident_type,status,created_at").single();
    if (error) return Response.json({ error: "incident_submit_failed" }, { status: 403, headers: noStore });
    return Response.json({ incident: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}
