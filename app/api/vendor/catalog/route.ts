import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const createSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable(),
  imageUrl: z.string().trim().url().max(2048).nullable(),
  imageUrls: z.array(z.string().trim().url().max(2048)).max(5).optional(),
  category: z.string().trim().min(1).max(80),
  departmentId: z.string().uuid().nullable().optional(),
  itemType: z.enum(["product", "service"]),
  volumeL: z.number().int().min(0).max(100000),
  priceMinor: z.number().int().min(0).max(100000000),
  prepTimeMinutes: z.number().int().min(0).max(1440),
  stockQty: z.number().int().min(0).nullable().optional(),
  lowStockThreshold: z.number().int().min(0).max(1000000).optional(),
  isFeatured: z.boolean().optional(),
  materialsIncluded: z.boolean().optional(),
  requiresCustomQuote: z.boolean().optional(),
  requiredVehicleTier: z.enum(["any","car","bakkie","truck"]).optional(),
  requiresBuyerCollection: z.boolean().optional(),
  collectionType: z.enum(["empties", "crates", "gas_cylinder", "none"]).optional(),
  preparationState: z.enum(["raw_butchery", "hot_shisanyama"]).nullable().optional(),
  livestockClass: z.enum(["poultry", "smallstock", "cattle"]).nullable().optional(),
  itemWeightKg: z.number().min(0).max(100000).nullable().optional(),
  isFuelBundle: z.boolean().optional(),
}).strict()
  .refine((value) => value.itemType === "service" ? value.volumeL === 0 : value.volumeL > 0)
  .refine((value) => value.category.toLowerCase() !== "livestock" || value.livestockClass !== undefined && value.livestockClass !== null)
  .refine((value) => value.category.toLowerCase() !== "braai_meat" || value.preparationState !== undefined && value.preparationState !== null)
  .refine((value) => value.requiresBuyerCollection !== true || value.collectionType !== undefined && value.collectionType !== "none");
const patchSchema = z.object({
  id: z.string().uuid(),
  isAvailable: z.boolean().optional(),
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  imageUrl: z.string().trim().url().max(2048).nullable().optional(),
  imageUrls: z.array(z.string().trim().url().max(2048)).max(5).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  departmentId: z.string().uuid().nullable().optional(),
  priceMinor: z.number().int().min(0).max(100000000).optional(),
  prepTimeMinutes: z.number().int().min(0).max(1440).optional(),
  stockQty: z.number().int().min(0).nullable().optional(),
  lowStockThreshold: z.number().int().min(0).max(1000000).optional(),
  isFeatured: z.boolean().optional(),
  materialsIncluded: z.boolean().optional(),
  requiresCustomQuote: z.boolean().optional(),
  requiredVehicleTier: z.enum(["any","car","bakkie","truck"]).optional(),
  requiresBuyerCollection: z.boolean().optional(),
  collectionType: z.enum(["empties", "crates", "gas_cylinder", "none"]).optional(),
  preparationState: z.enum(["raw_butchery", "hot_shisanyama"]).nullable().optional(),
  livestockClass: z.enum(["poultry", "smallstock", "cattle"]).nullable().optional(),
  itemWeightKg: z.number().min(0).max(100000).nullable().optional(),
  isFuelBundle: z.boolean().optional(),
}).strict()
  .refine((value) => Object.keys(value).some((key) => key !== "id"))
  .refine((value) => value.category?.toLowerCase() !== "livestock" || value.livestockClass !== undefined && value.livestockClass !== null)
  .refine((value) => value.category?.toLowerCase() !== "braai_meat" || value.preparationState !== undefined && value.preparationState !== null)
  .refine((value) => value.requiresBuyerCollection !== true || value.collectionType !== undefined && value.collectionType !== "none");
const noStore = { "cache-control": "no-store" };

async function getOwnerVendor() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { response: Response.json({ error: "authentication_required" }, { status: 401, headers: noStore }) };
  const { data: ownedVendor, error: ownerError } = await supabase.from("vendors")
    .select("id")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (ownerError) return { response: Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore }) };
  if (ownedVendor) return { supabase, vendor: ownedVendor, role: "owner" as const };
  const { data: staff, error: staffError } = await supabase.from("vendor_staff")
    .select("vendor_id,staff_role")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .maybeSingle();
  if (staffError) return { response: Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore }) };
  if (!staff || !["manager", "catalog_clerk"].includes(staff.staff_role)) {
    return { response: Response.json({ error: "catalog_access_denied" }, { status: 403, headers: noStore }) };
  }
  return { supabase, vendor: { id: staff.vendor_id }, role: staff.staff_role };
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_catalog_item" }, { status: 400, headers: noStore });
  try {
    const owner = await getOwnerVendor();
    if ("response" in owner) return owner.response;
    const { data, error } = await owner.supabase.from("catalog_items").insert({
      vendor_id: owner.vendor.id,
      name: parsed.data.name,
      description: parsed.data.description,
      image_url: parsed.data.imageUrl,
      ...(parsed.data.imageUrls !== undefined && { image_urls: parsed.data.imageUrls }),
      category: parsed.data.category,
      ...(parsed.data.departmentId !== undefined && { department_id: parsed.data.departmentId }),
      item_type: parsed.data.itemType,
      volume_l: parsed.data.volumeL,
      price_minor: parsed.data.priceMinor,
      prep_time_minutes: parsed.data.prepTimeMinutes,
      ...(parsed.data.stockQty !== undefined && { stock_qty: parsed.data.stockQty }),
      ...(parsed.data.lowStockThreshold !== undefined && { low_stock_threshold: parsed.data.lowStockThreshold }),
      ...(parsed.data.isFeatured !== undefined && { is_featured: parsed.data.isFeatured }),
      ...(parsed.data.materialsIncluded !== undefined && { materials_included: parsed.data.materialsIncluded }),
      ...(parsed.data.requiresCustomQuote !== undefined && { requires_custom_quote: parsed.data.requiresCustomQuote }),
      ...(parsed.data.requiredVehicleTier !== undefined && { required_vehicle_tier: parsed.data.requiredVehicleTier }),
      ...(parsed.data.requiresBuyerCollection !== undefined && { requires_buyer_collection: parsed.data.requiresBuyerCollection }),
      ...(parsed.data.collectionType !== undefined && { collection_type: parsed.data.collectionType }),
      ...(parsed.data.preparationState !== undefined && { preparation_state: parsed.data.preparationState }),
      ...(parsed.data.livestockClass !== undefined && { livestock_class: parsed.data.livestockClass }),
      ...(parsed.data.itemWeightKg !== undefined && { item_weight_kg: parsed.data.itemWeightKg }),
      ...(parsed.data.isFuelBundle !== undefined && { is_fuel_bundle: parsed.data.isFuelBundle }),
      is_available: true,
    }).select("id").single();
    if (error) return Response.json({ error: "catalog_save_failed" }, { status: 503, headers: noStore });
    return Response.json({ id: data.id }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_catalog_item" }, { status: 400, headers: noStore });
  try {
    const owner = await getOwnerVendor();
    if ("response" in owner) return owner.response;
    const updates = {
      ...(parsed.data.isAvailable !== undefined && { is_available: parsed.data.isAvailable }),
      ...(parsed.data.name !== undefined && { name: parsed.data.name }),
      ...(parsed.data.description !== undefined && { description: parsed.data.description }),
      ...(parsed.data.imageUrl !== undefined && { image_url: parsed.data.imageUrl }),
      ...(parsed.data.imageUrls !== undefined && { image_urls: parsed.data.imageUrls }),
      ...(parsed.data.category !== undefined && { category: parsed.data.category }),
      ...(parsed.data.departmentId !== undefined && { department_id: parsed.data.departmentId }),
      ...(parsed.data.priceMinor !== undefined && { price_minor: parsed.data.priceMinor }),
      ...(parsed.data.prepTimeMinutes !== undefined && { prep_time_minutes: parsed.data.prepTimeMinutes }),
      ...(parsed.data.stockQty !== undefined && { stock_qty: parsed.data.stockQty }),
      ...(parsed.data.lowStockThreshold !== undefined && { low_stock_threshold: parsed.data.lowStockThreshold }),
      ...(parsed.data.isFeatured !== undefined && { is_featured: parsed.data.isFeatured }),
      ...(parsed.data.materialsIncluded !== undefined && { materials_included: parsed.data.materialsIncluded }),
      ...(parsed.data.requiresCustomQuote !== undefined && { requires_custom_quote: parsed.data.requiresCustomQuote }),
      ...(parsed.data.requiredVehicleTier !== undefined && { required_vehicle_tier: parsed.data.requiredVehicleTier }),
      ...(parsed.data.requiresBuyerCollection !== undefined && { requires_buyer_collection: parsed.data.requiresBuyerCollection }),
      ...(parsed.data.collectionType !== undefined && { collection_type: parsed.data.collectionType }),
      ...(parsed.data.preparationState !== undefined && { preparation_state: parsed.data.preparationState }),
      ...(parsed.data.livestockClass !== undefined && { livestock_class: parsed.data.livestockClass }),
      ...(parsed.data.itemWeightKg !== undefined && { item_weight_kg: parsed.data.itemWeightKg }),
      ...(parsed.data.isFuelBundle !== undefined && { is_fuel_bundle: parsed.data.isFuelBundle }),
    };
    const { data, error } = await owner.supabase.from("catalog_items")
      .update(updates)
      .eq("id", parsed.data.id)
      .eq("vendor_id", owner.vendor.id)
      .select("id")
      .maybeSingle();
    if (error) return Response.json({ error: "catalog_update_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "catalog_item_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = z.object({ id: z.string().uuid() }).strict().safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_catalog_item" }, { status: 400, headers: noStore });
  try {
    const owner = await getOwnerVendor();
    if ("response" in owner) return owner.response;
    const { data, error } = await owner.supabase.from("catalog_items")
      .delete()
      .eq("id", parsed.data.id)
      .eq("vendor_id", owner.vendor.id)
      .select("id")
      .maybeSingle();
    if (error) return Response.json({ error: "catalog_delete_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "catalog_item_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}
