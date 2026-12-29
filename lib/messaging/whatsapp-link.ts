export function normalizeSouthAfricanWhatsAppNumber(value: string): string | null {
  let digits = value.trim().replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) digits = `27${digits.slice(1)}`;
  if (digits.length === 9) digits = `27${digits}`;
  if (!/^27[0-9]{9}$/.test(digits)) return null;
  return digits;
}

export function hasWhatsAppOrderConsent(preferences: unknown): boolean {
  if (typeof preferences !== "object" || preferences === null || Array.isArray(preferences)) return false;
  const orderUpdates = (preferences as Record<string, unknown>).order_updates;
  return typeof orderUpdates === "object" && orderUpdates !== null && !Array.isArray(orderUpdates)
    && (orderUpdates as Record<string, unknown>).whatsapp === true;
}

export function createWhatsAppLink(
  phone: string,
  message: string,
  consentEnabled: boolean,
): { url: string | null; requiresConsent: boolean } {
  if (!consentEnabled) return { url: null, requiresConsent: true };
  const number = normalizeSouthAfricanWhatsAppNumber(phone);
  const text = message.trim();
  if (!number || text.length === 0 || text.length > 1000) return { url: null, requiresConsent: false };
  return {
    url: `https://wa.me/${number}?text=${encodeURIComponent(text)}`,
    requiresConsent: false,
  };
}
