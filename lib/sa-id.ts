export function isValidSouthAfricanId(value: string): boolean {
  if (!/^\d{13}$/.test(value)) return false;
  const year = Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  const currentYear = new Date().getFullYear() % 100;
  const fullYear = year <= currentYear ? 2000 + year : 1900 + year;
  const date = new Date(Date.UTC(fullYear, month - 1, day));
  if (date.getUTCFullYear() !== fullYear || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;

  const digits = [...value].map(Number);
  const sum = digits.slice(0, 12).reduce((total, digit, index) => {
    if (index % 2 === 0) return total + digit;
    const doubled = String(digit * 2);
    return total + [...doubled].reduce((subtotal, part) => subtotal + Number(part), 0);
  }, 0);
  return (10 - (sum % 10)) % 10 === digits[12];
}
