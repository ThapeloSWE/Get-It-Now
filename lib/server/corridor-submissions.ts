import { z } from "zod";
import { SOUTH_AFRICAN_PROVINCES } from "../south-africa.ts";

const locationSchema = z.object({
  townName: z.string().trim().min(2).max(120),
  provinceName: z.string().trim().refine(
    (value) => SOUTH_AFRICAN_PROVINCES.some((province) => province === value),
    "invalid_province",
  ),
});

export const corridorSubmissionSchema = locationSchema.extend({
  corridorName: z.string().trim().min(2).max(120),
}).strict();

export const corridorLocationSchema = locationSchema.strict();
export type CorridorSubmission = z.infer<typeof corridorSubmissionSchema>;
