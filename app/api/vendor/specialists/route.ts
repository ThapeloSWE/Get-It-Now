import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getVendorContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const roleAllowed = (role: string) => ["owner", "manager", "technician"].includes(role);
const specialistCreate = z.object({
  resource: z.literal("specialist"),
  displayName: z.string().trim().min(1).max(160),
  specialty: z.string().trim().min(1).max(160),
  avatarUrl: z.string().url().max(2048).nullable().optional(),
  bio: z.string().trim().max(2000).nullable().optional(),
  commissionPercent: z.number().min(0).max(100).default(0),
  shiftSchedule: z.record(z.string(), z.unknown()).default({}),
}).strict();
const blockoutCreate = z.object({
  resource: z.literal("blockout"),
  specialistId: z.string().uuid().nullable().optional(),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().max(500).nullable().optional(),
}).strict().refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt));
const patchSchema = z.object({
  resource: z.enum(["specialist", "blockout"]),
  id: z.string().uuid(),
  displayName: z.string().trim().min(1).max(160).optional(),
  specialty: z.string().trim().min(1).max(160).optional(),
  avatarUrl: z.string().url().max(2048).nullable().optional(),
  bio: z.string().trim().max(2000).nullable().optional(),
  commissionPercent: z.number().min(0).max(100).optional(),
  shiftSchedule: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
  specialistId: z.string().uuid().nullable().optional(),
  startsAt: z.string().datetime({ offset: true }).optional(),
  endsAt: z.string().datetime({ offset: true }).optional(),
  reason: z.string().trim().max(500).nullable().optional(),
}).strict().refine(({ id: _id, resource: _resource, ...fields }) => Object.keys(fields).length > 0);

export async function GET(request: Request): Promise<Response> {
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!roleAllowed(context.role)) return Response.json({ error: "specialist_access_denied" }, { status: 403, headers: noStore });
    const resource = new URL(request.url).searchParams.get("resource");
    if (resource === "blockouts") {
      const { data, error } = await context.supabase.from("vendor_blocked_slots").select("id,specialist_id,starts_at,ends_at,reason")
        .eq("vendor_id", context.vendorId).order("starts_at", { ascending: true }).limit(200);
      if (error) return Response.json({ error: "blockouts_unavailable" }, { status: 503, headers: noStore });
      return Response.json({ blockouts: data ?? [] }, { headers: noStore });
    }
    const { data, error } = await context.supabase.from("vendor_specialists")
      .select("id,display_name,specialty,avatar_url,bio,commission_percent,shift_schedule,is_active,created_at")
      .eq("vendor_id", context.vendorId).order("created_at", { ascending: false });
    if (error) return Response.json({ error: "specialists_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ specialists: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsedSpecialist = specialistCreate.safeParse(body);
  const parsedBlockout = blockoutCreate.safeParse(body);
  if (!parsedSpecialist.success && !parsedBlockout.success) return Response.json({ error: "invalid_specialist_or_blockout" }, { status: 400, headers: noStore });
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!roleAllowed(context.role)) return Response.json({ error: "specialist_access_denied" }, { status: 403, headers: noStore });
    if (parsedSpecialist.success) {
      const row = parsedSpecialist.data;
      const { data, error } = await context.supabase.from("vendor_specialists").insert({
        vendor_id: context.vendorId,
        display_name: row.displayName,
        specialty: row.specialty,
        avatar_url: row.avatarUrl ?? null,
        bio: row.bio ?? null,
        commission_percent: row.commissionPercent,
        shift_schedule: row.shiftSchedule,
      }).select("id,display_name,specialty,is_active").single();
      if (error) return Response.json({ error: "specialist_save_failed" }, { status: 503, headers: noStore });
      return Response.json({ specialist: data }, { status: 201, headers: noStore });
    }
    if (!parsedBlockout.success) {
      return Response.json({ error: "invalid_specialist_or_blockout" }, { status: 400, headers: noStore });
    }
    const row = parsedBlockout.data;
    const { data, error } = await context.supabase.from("vendor_blocked_slots").insert({
      vendor_id: context.vendorId,
      specialist_id: row.specialistId ?? null,
      starts_at: row.startsAt,
      ends_at: row.endsAt,
      reason: row.reason ?? null,
    }).select("id,starts_at,ends_at").single();
    if (error) return Response.json({ error: "blockout_save_failed" }, { status: 503, headers: noStore });
    return Response.json({ blockout: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_specialist_or_blockout" }, { status: 400, headers: noStore });
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!roleAllowed(context.role)) return Response.json({ error: "specialist_access_denied" }, { status: 403, headers: noStore });
    const { id, resource, ...fields } = parsed.data;
    const table = resource === "specialist" ? "vendor_specialists" : "vendor_blocked_slots";
    const updates = resource === "specialist" ? {
      ...(fields.displayName !== undefined && { display_name: fields.displayName }),
      ...(fields.specialty !== undefined && { specialty: fields.specialty }),
      ...(fields.avatarUrl !== undefined && { avatar_url: fields.avatarUrl }),
      ...(fields.bio !== undefined && { bio: fields.bio }),
      ...(fields.commissionPercent !== undefined && { commission_percent: fields.commissionPercent }),
      ...(fields.shiftSchedule !== undefined && { shift_schedule: fields.shiftSchedule }),
      ...(fields.isActive !== undefined && { is_active: fields.isActive }),
    } : {
      ...(fields.specialistId !== undefined && { specialist_id: fields.specialistId }),
      ...(fields.startsAt !== undefined && { starts_at: fields.startsAt }),
      ...(fields.endsAt !== undefined && { ends_at: fields.endsAt }),
      ...(fields.reason !== undefined && { reason: fields.reason }),
    };
    const { data, error } = await context.supabase.from(table).update(updates).eq("id", id)
      .eq("vendor_id", context.vendorId).select("id").maybeSingle();
    if (error) return Response.json({ error: "specialist_update_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "specialist_or_blockout_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}
