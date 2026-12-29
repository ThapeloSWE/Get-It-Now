import { z } from "zod";

export const createBuyerAddressSchema = z.object({
  label: z.string().trim().min(1).max(80),
  province: z.string().trim().max(80).nullable(),
  district: z.string().trim().max(120).nullable(),
  streetAddress: z.string().trim().min(1).max(500),
  landmarkNotes: z.string().trim().max(1000).nullable(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  handoverPreference: z.enum(["direct", "gate", "security"]),
  isDefault: z.boolean(),
}).strict();

export const patchBuyerAddressSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("default"), id: z.string().uuid() }).strict(),
  createBuyerAddressSchema.extend({ action: z.literal("edit"), id: z.string().uuid() }).strict(),
]);
