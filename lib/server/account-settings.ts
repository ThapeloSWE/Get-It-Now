import { z } from "zod";

export const accountSettingsSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().min(10).max(25).optional(),
  defaultTown: z.string().trim().max(120).optional(),
  lowDataMode: z.boolean().optional(),
  defaultSubstitutionRule: z.enum(["contact_first", "closest_match", "auto_refund"]).optional(),
  cutleryDefault: z.boolean().optional(),
  notificationPrefs: z.object({
    order_updates: z.object({ push: z.boolean(), email: z.boolean(), whatsapp: z.boolean() }).strict(),
    promos: z.object({ push: z.boolean(), email: z.boolean(), whatsapp: z.boolean() }).strict(),
  }).strict().optional(),
}).strict()
  .refine((value) => Object.keys(value).length > 0)
  .refine((value) => (value.firstName === undefined) === (value.lastName === undefined));
