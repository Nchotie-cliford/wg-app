import type { SafeMember } from "./members";

/**
 * Balances and settle-up, entirely in integer cents, so a flat that is all
 * square really shows 0,00 € and suggested payments are exact.
 *
 * net = paid - owed + paymentsSent - paymentsReceived (confirmed payments only)
 * Positive: the flat owes you. Negative: you owe.
 */

export type Balance = { member: SafeMember; paidCents: number; netCents: number };
export type Settlement = { from: SafeMember; to: SafeMember; amountCents: number };

/**
 * Who pays whom so everyone ends at zero. Largest debtor pays largest creditor
 * first, which needs at most (members - 1) payments. Exact in cents.
 */
export function computeSettlements(
  balances: { member: SafeMember; netCents: number }[]
): Settlement[] {
  const total = balances.reduce((sum, b) => sum + b.netCents, 0);
  if (total !== 0 && process.env.NODE_ENV !== "production") {
    // A missing share row or a bad payment can leave the flat unbalanced.
    // Don't fail a page over it, but make it loud during development.
    console.warn(`[balances] net positions sum to ${total} cents, not zero`);
  }

  const debtors = balances
    .filter((b) => b.netCents < 0)
    .map((b) => ({ member: b.member, left: -b.netCents }))
    .sort((a, b) => b.left - a.left || a.member.order - b.member.order);
  const creditors = balances
    .filter((b) => b.netCents > 0)
    .map((b) => ({ member: b.member, left: b.netCents }))
    .sort((a, b) => b.left - a.left || a.member.order - b.member.order);

  const settlements: Settlement[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].left, creditors[j].left);
    settlements.push({ from: debtors[i].member, to: creditors[j].member, amountCents: pay });
    debtors[i].left -= pay;
    creditors[j].left -= pay;
    if (debtors[i].left === 0) i++;
    if (creditors[j].left === 0) j++;
  }
  return settlements;
}

/* -------------------------------------------------------------------------- */
/*  Monthly spending history (Europe/Berlin months)                            */
/* -------------------------------------------------------------------------- */

export type LedgerExpense = {
  id: number;
  amountCents: number;
  paidById: number;
  date: Date;
  shares: { memberId: number; cents: number }[];
};

export type MonthGroup = {
  key: string; // "2026-11"
  label: string; // "November 2026"
  totalCents: number;
  /** What each member spent on the flat that month: their shares. */
  shareCents: Record<number, number>;
  /** What each member paid out of pocket that month. */
  paidCents: Record<number, number>;
  count: number;
};

const berlinMonthParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
});
const monthLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

/** The flat's calendar month of `date`, as "YYYY-MM". */
export function berlinMonthKey(date: Date): string {
  const parts = berlinMonthParts.formatToParts(date);
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  return `${y}-${m}`;
}

/**
 * Groups expenses by the flat's (Berlin) calendar month. Settle-up payments
 * are deliberately not part of this: paying off February in March would make
 * March look lopsided. This is "who spent what", not "who owes what".
 */
export function groupByMonth(expenses: LedgerExpense[], monthsBack = 6): MonthGroup[] {
  const groups = new Map<string, MonthGroup>();
  for (const e of expenses) {
    const key = berlinMonthKey(e.date);
    let g = groups.get(key);
    if (!g) {
      const [y, m] = key.split("-").map(Number);
      g = {
        key,
        label: monthLabel.format(new Date(Date.UTC(y, m - 1, 1))),
        totalCents: 0,
        shareCents: {},
        paidCents: {},
        count: 0,
      };
      groups.set(key, g);
    }
    g.totalCents += e.amountCents;
    g.count++;
    g.paidCents[e.paidById] = (g.paidCents[e.paidById] ?? 0) + e.amountCents;
    for (const s of e.shares) g.shareCents[s.memberId] = (g.shareCents[s.memberId] ?? 0) + s.cents;
  }
  return [...groups.values()].sort((a, b) => (a.key < b.key ? 1 : -1)).slice(0, monthsBack);
}
