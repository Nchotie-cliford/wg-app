"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { parseEuroCents } from "@/lib/money";
import { notifyLater } from "@/lib/notify";
import { paymentPendingNotice, paymentAnsweredNotice, paymentRemovedNotice } from "@/lib/moneyNotifications";

/**
 * Payments are two-step: the payer records "I paid you", the receiver confirms
 * the money arrived. Only confirmed payments change balances; pending ones are
 * shown separately and already count for settle-up suggestions, so nobody is
 * asked to pay twice while waiting.
 */

const MAX_PAYMENT_CENTS = 100_000_00;

function revalidateBalances() {
  revalidatePath("/balances");
  revalidatePath("/");
}

export async function recordPayment(
  _prev: { error?: string; ok?: boolean },
  formData: FormData
): Promise<{ error?: string; ok?: boolean }> {
  const me = await requireMember();
  const toId = Number(formData.get("toId"));
  const amountCents = parseEuroCents(String(formData.get("amount") ?? ""));

  if (!Number.isInteger(toId) || toId === me.id) return { error: "Pick who you paid 🤔" };
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return { error: "That doesn't look like a valid amount 🤔 Try 12,50" };
  }
  if (amountCents > MAX_PAYMENT_CENTS) return { error: "That's a suspiciously large amount 😅" };

  const to = await prisma.member.findUnique({ where: { id: toId }, select: { id: true } });
  if (!to) return { error: "Pick who you paid 🤔" };

  // The payer is always the session member, never taken from the form.
  const payment = await prisma.payment.create({
    data: { fromId: me.id, toId, amountCents },
    select: { id: true, toId: true, amountCents: true },
  });
  notifyLater([paymentPendingNotice({ ...payment, fromName: me.name })]);
  revalidateBalances();
  return { ok: true };
}

/** The receiver confirms the money arrived. */
export async function confirmPayment(formData: FormData) {
  const me = await requireMember();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;

  // Conditional update: only the receiver, only while pending, only once.
  const { count } = await prisma.payment.updateMany({
    where: { id, toId: me.id, confirmedAt: null },
    data: { confirmedAt: new Date() },
  });
  if (count === 0) return;

  const payment = await prisma.payment.findUnique({
    where: { id },
    select: { id: true, fromId: true, amountCents: true },
  });
  if (payment) {
    notifyLater([paymentAnsweredNotice({ ...payment, toName: me.name, confirmed: true })]);
  }
  revalidateBalances();
}

/** The receiver says the money never arrived: the pending payment is removed. */
export async function rejectPayment(formData: FormData) {
  const me = await requireMember();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;

  const payment = await prisma.payment.findUnique({
    where: { id },
    select: { id: true, fromId: true, amountCents: true },
  });
  const { count } = await prisma.payment.deleteMany({
    where: { id, toId: me.id, confirmedAt: null },
  });
  if (count === 0 || !payment) return;

  notifyLater([paymentAnsweredNotice({ ...payment, toName: me.name, confirmed: false })]);
  revalidateBalances();
}

/**
 * Removing a payment: the payer can cancel it while it is still pending (a
 * typo, wrong person). Once confirmed only the receiver can undo it, since
 * they are the one who vouched for it. The other side is told either way.
 */
export async function deletePayment(formData: FormData) {
  const me = await requireMember();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;

  const allowed = {
    id,
    OR: [
      { fromId: me.id, confirmedAt: null },
      { toId: me.id, confirmedAt: { not: null } },
    ],
  };

  const payment = await prisma.payment.findFirst({
    where: allowed,
    select: {
      id: true,
      fromId: true,
      toId: true,
      amountCents: true,
      confirmedAt: true,
      from: { select: { name: true } },
      to: { select: { name: true } },
    },
  });
  if (!payment) return;

  const { count } = await prisma.payment.deleteMany({ where: allowed });
  if (count === 0) return;

  const wasConfirmed = payment.confirmedAt !== null;
  notifyLater([
    paymentRemovedNotice({
      id: payment.id,
      memberId: wasConfirmed ? payment.fromId : payment.toId,
      otherName: wasConfirmed ? payment.to.name : payment.from.name,
      amountCents: payment.amountCents,
      wasConfirmed,
    }),
  ]);
  revalidateBalances();
}
