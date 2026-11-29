/**
 * Expense dates. The form sends a calendar day ("2026-11-28") in the flat's
 * time zone. Today means "now"; another day is stored at 12:00 UTC, which is
 * the same calendar day in Berlin all year round (13:00 or 14:00 there).
 * Pure, safe on client and server.
 */

const DAY_MS = 86_400_000;
const MAX_AGE_DAYS = 366;

const berlinDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" of `date` in Berlin. */
export function berlinDayKey(date: Date): string {
  return berlinDay.format(date);
}

const shortDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  day: "numeric",
  month: "short",
});

/** "28 Nov", in the flat's time zone (servers run in UTC). */
export function formatBerlinShortDay(date: Date): string {
  return shortDay.format(date);
}

/** Bounds for the date picker: [a year ago, today], as "YYYY-MM-DD". */
export function expenseDateBounds(now = new Date()): { min: string; max: string } {
  return {
    min: berlinDayKey(new Date(now.getTime() - (MAX_AGE_DAYS - 1) * DAY_MS)),
    max: berlinDayKey(now),
  };
}

export function expenseDateFromInput(
  raw: string,
  now = new Date()
): { date: Date | null } | { error: string } {
  const value = raw.trim();
  if (value === "" || value === berlinDayKey(now)) return { date: null };

  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return { error: "That date doesn't look right 📅" };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d, 12));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    return { error: "That date doesn't exist 📅" };
  }
  // Compare calendar days, not instants: otherwise "tomorrow" can slip through
  // depending on the time of day. "YYYY-MM-DD" sorts chronologically as text.
  const bounds = expenseDateBounds(now);
  if (value > bounds.max) {
    return { error: "That's in the future 🔮 Add it when it happens." };
  }
  if (value < bounds.min) {
    return { error: "That's more than a year ago 📅" };
  }
  return { date };
}
