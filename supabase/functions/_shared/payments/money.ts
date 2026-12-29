// Converts a provider decimal amount in rand ("477.00", "1", 10.5) to integer cents without floats.
export function parseRandToMinor(value: unknown): number | null {
  let text: string;
  if (typeof value === "string") {
    text = value.trim();
  } else if (typeof value === "number" && Number.isFinite(value)) {
    text = String(value);
  } else {
    return null;
  }

  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;

  const rand = Number(match[1]);
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  return rand * 100 + cents;
}
