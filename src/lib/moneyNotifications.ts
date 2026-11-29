import "server-only";
import { euro } from "./balances";
import type { NotificationInput } from "./notify";

type ExpenseForNotice = {
  id: number;
  title: string;
  amount: number;
  paidById: number;
  shares: { memberId: number; cents: number }[];
};

/**
 * "New expense" notices: one per member who has a share in it, except the
 * person who paid (they just entered it, or it is their own recurring bill).
 */
export function expenseNotices(
  expense: ExpenseForNotice,
  payerName: string,
  opts: { recurring?: boolean } = {}
): NotificationInput[] {
  return expense.shares
    .filter((s) => s.memberId !== expense.paidById && s.cents > 0)
    .map((s) => ({
      memberId: s.memberId,
      category: "money" as const,
      title: opts.recurring
        ? `🔁 ${expense.title} was added`
        : `🧾 New expense: ${expense.title}`,
      body: `${payerName} paid ${euro(expense.amount)} · your share ${euro(s.cents / 100)}`,
      url: "/expenses",
      dedupeKey: `expense:${expense.id}`,
    }));
}

/** "Someone paid you" notice for the payment's recipient. */
export function paymentNotice(payment: {
  id: number;
  toId: number;
  amount: number;
  fromName: string;
}): NotificationInput {
  return {
    memberId: payment.toId,
    category: "money",
    title: `💸 ${payment.fromName} paid you ${euro(payment.amount)}`,
    body: "Marked as paid in Balances. Check it arrived!",
    url: "/balances",
    dedupeKey: `payment:${payment.id}`,
  };
}
