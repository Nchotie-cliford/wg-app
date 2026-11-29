import "server-only";
import { prisma } from "./prisma";
import { splitEvenCents } from "./money";
import { notify, type NotificationInput } from "./notify";
import { expenseNotices } from "./moneyNotifications";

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
    prisma.member.findMany({ select: { id: true, name: true } }),
  ]);
  if (due.length === 0) return;

  const nameOf = new Map(members.map((m) => [m.id, m.name]));
  const notices: NotificationInput[] = [];

  for (const r of due) {
    const created = await prisma.$transaction(async (tx) => {
      // Claim the month. The conditional update serialises on the row, so of
      // two concurrent runs exactly one sees count === 1; the other skips.
      const claimed = await tx.recurringExpense.updateMany({
        where: {
          id: r.id,
          OR: [{ lastGeneratedPeriod: null }, { lastGeneratedPeriod: { not: period } }],
        },
        data: { lastGeneratedPeriod: period },
      });
      if (claimed.count === 0) return null;

      const totalCents = r.amountCents;
      const shares = splitEvenCents(
        totalCents,
        members.map((m) => m.id),
        r.paidById
      );
      return tx.expense.create({
        select: {
          id: true,
          title: true,
          amountCents: true,
          paidById: true,
          shares: { select: { memberId: true, cents: true } },
        },
        data: {
          title: r.title,
          category: r.category,
          amountCents: totalCents,
          paidById: r.paidById,
          createdById: r.addedById,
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
    if (created) {
      notices.push(
        ...expenseNotices(created, nameOf.get(r.paidById) ?? "Someone", { recurring: true })
      );
    }
  }

  // After the loop, outside any transaction: a push failure must never roll
  // back (and so re-generate) a bill.
  try {
    await notify(notices);
  } catch (err) {
    console.error("[recurring] notify failed", err);
  }
}
