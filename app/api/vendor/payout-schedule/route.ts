import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getVendorContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const scheduleSchema = z.object({
  payoutSchedule: z.enum(["weekly", "48h"]),
}).strict();

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  const parsed = scheduleSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_payout_schedule" }, { status: 400, headers: noStore });
  }
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (context.role !== "owner") {
      return Response.json({ error: "vendor_owner_required" }, { status: 403, headers: noStore });
    }
    const { data, error } = await context.supabase.rpc("set_vendor_payout_schedule", {
      p_vendor_id: context.vendorId,
      p_schedule: parsed.data.payoutSchedule,
    });
    if (error) {
      const code = error.message.match(/(authentication_required|invalid_payout_schedule|vendor_not_found|vendor_owner_required)/)?.[1];
      return Response.json({ error: code ?? "payout_schedule_update_failed" }, {
        status: code ? 409 : 503,
        headers: noStore,
      });
    }
    return Response.json({ payout: data }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}
