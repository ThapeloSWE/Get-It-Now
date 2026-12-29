import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isSameOriginSubmission } from "../../../../../lib/server/early-access.ts";
import { getServerEnv } from "../../../../../lib/server/env.ts";
import { getDriverContext, isResponse } from "../../../../../lib/server/portal-access.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const schema = z.object({
  leg: z.enum(["collect_from_buyer", "deliver_to_store"]),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
}).strict();

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "invalid_order_id" }, { status: 400, headers: noStore });
  }
  try {
    const driver = await getDriverContext();
    if (isResponse(driver)) return driver;
    const env = getServerEnv();
    const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.rpc("get_reverse_trip_route_target", {
      p_order_id: id,
      p_driver_id: driver.userId,
    });
    if (error) return Response.json({ error: "route_target_unavailable" }, { status: 503, headers: noStore });
    const target = data as {
      ok?: boolean;
      code?: string;
      leg?: string;
      store_name?: string;
      latitude?: number;
      longitude?: number;
    };
    if (!target.ok || typeof target.latitude !== "number" || typeof target.longitude !== "number") {
      return Response.json({ error: target.code ?? "route_target_unavailable" }, {
        status: target.code === "not_assigned" ? 403 : 409,
        headers: noStore,
      });
    }
    return Response.json({
      leg: target.leg,
      storeName: target.store_name ?? null,
      latitude: target.latitude,
      longitude: target.longitude,
    }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "invalid_order_id" }, { status: 400, headers: noStore });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_collection_details" }, { status: 400, headers: noStore });

  try {
    const driver = await getDriverContext();
    if (isResponse(driver)) return driver;
    const env = getServerEnv();
    const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.rpc("advance_reverse_trip_collection", {
      p_order_id: id,
      p_driver_id: driver.userId,
      p_leg: parsed.data.leg,
      p_latitude: parsed.data.latitude,
      p_longitude: parsed.data.longitude,
    });
    if (error) return Response.json({ error: "collection_step_unavailable" }, { status: 503, headers: noStore });
    const outcome = data as {
      ok?: boolean;
      code?: string;
      buyer_collection_status?: string;
      remaining_store_count?: number;
    };
    if (!outcome.ok) {
      const status = outcome.code === "not_assigned" ? 403 : 409;
      return Response.json({ error: outcome.code ?? "collection_step_rejected" }, { status, headers: noStore });
    }
    return Response.json({
      status: outcome.buyer_collection_status,
      remainingStoreCount: outcome.remaining_store_count,
    }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}
