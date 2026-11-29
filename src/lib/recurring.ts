import "server-only";
import { prisma } from "./prisma";
import { splitEvenCents } from "./money";

const berlinMonth = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
});

/** The flat's calendar month containing `date`, as "YYYY-MM". */
export function billingPeriod(date: Date): string {
  const parts = berlinMonth.formatToParts(date);
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  return `${y}-${m}`;
}

/**
 * Generates each active recurring bill at most once per month.
 *
 * "Already generated" is tracked on the bill itself (`lastGeneratedPeriod`),
 * not inferred from whether an expense exists this month. Inferring it meant a
 * payer who deleted this month's generated expense got it recreated by the next
 * daily cron run, and two overlapping runs could both insert it.
 */
export async function generateDueRecurringExpenses(date = new Date()) {
  const period = billingPeriod(date);
  const [due, members] = await Promise.all([
    prisma.recurringExpense.findMany({
      where: {
        active: true,
        OR: [{ lastGeneratedPeriod: null }, { lastGeneratedPeriod: { not: period } }],
      },
    }),
    prisma.member.findMany({ select: { id: true } }),
  ]);
  if (due.length === 0) return;

  for (const r of due) {
    await prisma.$transaction(async (tx) => {
      // Claim the month. The conditional update serialises on the row, so of
      // two concurrent runs exactly one sees count === 1; the other skips.
      const claimed = await tx.recurringExpense.updateMany({
        where: {
          id: r.id,
          OR: [{ lastGeneratedPeriod: null }, { lastGeneratedPeriod: { not: period } }],
        },
        data: { lastGeneratedPeriod: period },
      });
      if (claimed.count === 0) return;

      const totalCents = Math.round(r.amount * 100);
      const shares = splitEvenCents(
        totalCents,
        members.map((m) => m.id),
        r.paidById
      );
      await tx.expense.create({
        data: {
          title: r.title,
          category: r.category,
          amount: totalCents / 100,
          paidById: r.paidById,
          recurringId: r.id,
          shares: {
            create: Object.entries(shares).map(([memberId, cents]) => ({
              memberId: Number(memberId),
              cents,
            })),
          },
        },
      });
    });
  }
}
