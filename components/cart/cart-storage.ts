import { z } from "zod";

const storedCartSchema = z.array(z.object({
  catalogItemId: z.string().min(1).max(100),
  vendorId: z.string().min(1).max(100),
  vendorName: z.string().min(1).max(160),
  name: z.string().min(1).max(200),
  imageUrl: z.string().max(2048).nullable().optional(),
  category: z.string().trim().min(1).max(80).optional(),
  requiresBuyerCollection: z.boolean().optional(),
  collectionType: z.enum(["empties", "crates", "gas_cylinder", "none"]).optional(),
  preparationState: z.enum(["raw_butchery", "hot_shisanyama"]).nullable().optional(),
  priceMinor: z.number().int().min(0).max(Math.floor(Number.MAX_SAFE_INTEGER / (50 * 99))),
  basePriceMinor: z.number().int().min(0).max(Math.floor(Number.MAX_SAFE_INTEGER / (50 * 99))).optional(),
  quantity: z.number().int().min(1).max(99),
}).strict()).max(50).refine(
  (items) => new Set(items.map((item) => item.catalogItemId)).size === items.length,
);

export type CartItem = z.infer<typeof storedCartSchema>[number];

export function parseStoredCart(value: string): CartItem[] | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(value);
  } catch {
    return null;
  }
  const parsed = storedCartSchema.safeParse(decoded);
  return parsed.success ? parsed.data : null;
}
