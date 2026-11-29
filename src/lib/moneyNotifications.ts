import "server-only";
import { formatCents } from "./money";
import type { NotificationInput } from "./notify";

type ExpenseForNotice = {
  id: number;
  title: string;
  amountCents: number;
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
      body: `${payerName} paid ${formatCents(expense.amountCents)} · your share ${formatCents(s.cents)}`,
      url: "/expenses",
      dedupeKey: `expense:${expense.id}`,
    }));
}

/** An expense someone else entered was changed: tell everyone involved. */
export function expenseEditedNotices(
  expense: ExpenseForNotice,
  editorId: number,
  editorName: string,
  memberIds: number[]
): NotificationInput[] {
  const share = new Map(expense.shares.map((s) => [s.memberId, s.cents]));
  const stamp = Date.now();
  return memberIds
    .filter((id) => id !== editorId)
    .map((memberId) => ({
      memberId,
      category: "money" as const,
      title: `✏️ ${expense.title} was changed`,
      body: `${editorName} edited it: now ${formatCents(expense.amountCents)}, your share ${formatCents(share.get(memberId) ?? 0)}.`,
      url: "/expenses",
      dedupeKey: `expense-edit:${expense.id}:${stamp}`,
    }));
}

/** The receiver is asked to confirm the money actually arrived. */
export function paymentPendingNotice(payment: {
  id: number;
  toId: number;
  amountCents: number;
  fromName: string;
}): NotificationInput {
  return {
    memberId: payment.toId,
    category: "money",
    title: `💸 ${payment.fromName} says they paid you ${formatCents(payment.amountCents)}`,
    body: "Did it arrive? Confirm it in Balances so it counts.",
    url: "/balances",
    dedupeKey: `payment:${payment.id}`,
  };
}

/** The payer hears back once the receiver confirms or rejects. */
export function paymentAnsweredNotice(payment: {
  id: number;
  fromId: number;
  amountCents: number;
  toName: string;
  confirmed: boolean;
}): NotificationInput {
  return {
    memberId: payment.fromId,
    category: "money",
    title: payment.confirmed
      ? `✅ ${payment.toName} confirmed your ${formatCents(payment.amountCents)}`
      : `❓ ${payment.toName} didn't get your ${formatCents(payment.amountCents)}`,
    body: payment.confirmed
      ? "It now counts in Balances."
      : "They marked it as not received, so it was removed. Have a quick chat?",
    url: "/balances",
    dedupeKey: `payment-answer:${payment.id}`,
  };
}
