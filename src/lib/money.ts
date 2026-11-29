/**
 * Money helpers. Every amount in the app is an integer number of cents; euros
 * only exist at the edges (parsing what someone typed, formatting for display).
 * Pure functions, safe on client and server.
 */

/**
 * Parses what a flatmate types into whole cents, or NaN when it isn't a clear
 * amount. Works on the digits as text, never through floating point.
 *
 *   "12,50"  "12.50"  "12,5"  "12"            -> 1250 / 1250 / 1250 / 1200
 *   "1.200"  "1.200,00"  "1 200"  "1,200.00"  -> 120000 (thousands separators)
 *   "12,50 €"  "€12.50"  "12.50 EUR"          -> 1250
 *   "12.345" -> 1234500: a dot followed by exactly three digits is a German
 *   thousands separator, so forms show a preview ("= 12.345,00 €") before saving.
 */
export function parseEuroCents(input: string): number {
  let s = String(input ?? "")
    .trim()
    .replace(/€|eur(o|os)?/gi, "")
    .replace(/[\s  ']/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return NaN;

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let intPart: string;
  let fracPart = "";

  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: whichever comes last is the decimal separator.
    const decimalAt = Math.max(lastDot, lastComma);
    const thousandsSep = lastDot > lastComma ? "," : ".";
    intPart = s.slice(0, decimalAt);
    fracPart = s.slice(decimalAt + 1);
    if (!isGroupedThousands(intPart, thousandsSep) && intPart.includes(thousandsSep)) return NaN;
    intPart = intPart.split(thousandsSep).join("");
  } else if (lastComma >= 0) {
    // German decimal comma; several commas can only be thousands groups.
    const parts = s.split(",");
    if (parts.length > 2) {
      if (!isGroupedThousands(s, ",")) return NaN;
      intPart = parts.join("");
    } else {
      [intPart, fracPart] = parts;
    }
  } else if (lastDot >= 0) {
    if (isGroupedThousands(s, ".")) {
      intPart = s.split(".").join(""); // "1.200" = 1200 in German
    } else {
      const parts = s.split(".");
      if (parts.length > 2) return NaN;
      [intPart, fracPart] = parts;
    }
  } else {
    intPart = s;
  }

  if (intPart === "") intPart = "0";
  if (!/^\d+$/.test(intPart) || !/^\d{0,2}$/.test(fracPart)) return NaN;
  if (intPart.length > 9) return NaN; // far beyond anything a flat pays
  return Number(intPart) * 100 + Number(fracPart.padEnd(2, "0"));
}

/** "1.234.567" with sep "." -> true: 1-3 digits, then groups of exactly 3. */
function isGroupedThousands(s: string, sep: "." | ","): boolean {
  const esc = sep === "." ? "\\." : ",";
  if (!new RegExp(`^\\d{1,3}(${esc}\\d{3})+$`).test(s)) return false;
  // "0.123" looks like a (short) group, but a leading zero never belongs to a
  // thousands grouping: reject it so it cannot silently become 123 €.
  return !s.startsWith(`0${sep}`);
}

const eurFormat = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });

/** 123456 -> "1.234,56 €". */
export function formatCents(cents: number): string {
  if (!Number.isInteger(cents) && process.env.NODE_ENV !== "production") {
    throw new Error(`formatCents expects integer cents, received ${cents}`);
  }
  // Avoid "-0,00 €".
  return eurFormat.format((cents === 0 ? 0 : cents) / 100);
}

/** Cents as an editable German string for inputs: 123456 -> "1234,56". */
export function centsToInput(cents: number): string {
  const abs = Math.abs(cents);
  const s = `${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
  return cents < 0 ? `-${s}` : s;
}

/**
 * Splits `totalCents` as evenly as possible. Remainder cents go one each to
 * the first members in the list, starting with the payer if they are part of
 * it, so no one ever pays more than one cent over an even share.
 */
export function splitEvenCents(
  totalCents: number,
  memberIds: number[],
  payerId: number
): Record<number, number> {
  const n = memberIds.length;
  const result: Record<number, number> = {};
  if (n === 0) return result;
  const base = Math.floor(totalCents / n);
  let remainder = totalCents - base * n;
  const ordered = memberIds.includes(payerId)
    ? [payerId, ...memberIds.filter((id) => id !== payerId)]
    : memberIds;
  for (const id of ordered) {
    result[id] = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
  }
  return result;
}
