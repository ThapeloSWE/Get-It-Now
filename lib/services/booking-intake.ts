import { z } from "zod";
import { normalizeSouthAfricanWhatsAppNumber } from "../messaging/whatsapp-link.ts";

export const serviceBookingIntakeSchema = z.object({
  notes: z.string().max(2000).optional(),
  bookForSomeoneElse: z.boolean().optional(),
  recipientName: z.string().trim().min(1).max(120).optional(),
  recipientPhone: z.string().trim().min(1).max(32).optional(),
}).strict().superRefine((answers, context) => {
  if (!answers.bookForSomeoneElse) return;
  if (!answers.recipientName) {
    context.addIssue({ code: "custom", path: ["recipientName"], message: "Recipient name is required." });
  }
  if (!answers.recipientPhone || !normalizeSouthAfricanWhatsAppNumber(answers.recipientPhone)) {
    context.addIssue({ code: "custom", path: ["recipientPhone"], message: "A valid South African phone number is required." });
  }
}).transform((answers) => {
  if (!answers.bookForSomeoneElse || !answers.recipientPhone) return answers;
  const number = normalizeSouthAfricanWhatsAppNumber(answers.recipientPhone);
  return number ? { ...answers, recipientPhone: `+${number}` } : answers;
});
