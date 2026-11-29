"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { parseEuroCents, splitEvenCents, formatCents } from "@/lib/money";
import { CATEGORIES } from "@/lib/categories";
import { getMembers } from "@/lib/data";
import { notifyLater, type NotificationInput } from "@/lib/notify";
import { expenseNotices, expenseEditedNotices } from "@/lib/moneyNotifications";
import { expenseDateFromInput, berlinDayKey } from "@/lib/expenseDate";

const CATEGORY_NAMES = new Set<string>(CATEGORIES.map((c) => c.name));
const MAX_TITLE = 80;
const MAX_AMOUNT_CENTS = 100_000_00; // 100k € sanity ceiling

type FormState = { error?: string; ok?: boolean };

type ParsedExpense = {
  title: string;
  category: string;
  totalCents: number;
  paidById: number;
  date: Date | null; // null = "now"
  shares: Record<number, number>;
};

const NOTICE_SELECT = {
  id: true,
  title: true,
  amountCents: true,
  paidById: true,
  updatedAt: true,
  shares: { select: { memberId: true, cents: true } },
} as const;

/** Validates the add/edit form. Amounts are exact cents end to end. */
async function parseExpenseForm(
  formData: FormData,
  meId: number
): Promise<{ error: string } | { data: ParsedExpense }> {
  const title = String(formData.get("title") ?? "").trim().slice(0, MAX_TITLE);
  const categoryRaw = String(formData.get("category") ?? "Other");
  const category = CATEGORY_NAMES.has(categoryRaw) ? categoryRaw : "Other";
  const totalCents = parseEuroCents(String(formData.get("amount") ?? ""));
  const mode = String(formData.get("mode") ?? "equal");

  if (!title) return { error: "Give it a name! 📝" };
  if (!Number.isFinite(totalCents) || totalCents <= 0) {
    return { error: "That doesn't look like a valid price 🤔 Try 12,50" };
  }
  if (totalCents > MAX_AMOUNT_CENTS) {
    return { error: "That's a suspiciously large amount 😅" };
  }

  const dateResult = expenseDateFromInput(String(formData.get("date") ?? ""));
  if ("error" in dateResult) return { error: dateResult.error };

  // The set of real member ids: every share and the payer must be in here.
  const validIds = new Set(
    (await prisma.member.findMany({ select: { id: true } })).map((m) => m.id)
  );
  const paidByRaw = Number(formData.get("paidById"));
  const paidById = validIds.has(paidByRaw) ? paidByRaw : meId;

  let shares: Record<number, number>;
  if (mode === "custom") {
    const entries: [number, number][] = [];
    for (const id of validIds) {
      const raw = String(formData.get(`share_${id}`) ?? "").trim();
      if (raw === "") continue;
      const cents = parseEuroCents(raw);
      if (!Number.isFinite(cents)) {
        return { error: `"${raw.slice(0, 20)}" isn't a valid amount 🤔` };
      }
      if (cents > 0) entries.push([id, cents]);
    }
    if (entries.length === 0) {
      return { error: "Pick at least one person to split with 🤔" };
    }
    const sum = entries.reduce((s, [, c]) => s + c, 0);
    if (sum !== totalCents) {
      return {
        error: `The split must add up to ${formatCents(totalCents)} (currently ${formatCents(sum)}) 🧮`,
      };
    }
    shares = Object.fromEntries(entries);
  } else {
    const splitWith = [
      ...new Set(
        formData
          .getAll("splitWith")
          .map((v) => Number(v))
          .filter((n) => validIds.has(n))
      ),
    ];
    if (splitWith.length === 0) {
      return { error: "Pick at least one person to split with 🤔" };
    }
    shares = splitEvenCents(totalCents, splitWith, paidById);
  }

  return {
    data: { title, category, totalCents, paidById, date: dateResult.date, shares },
  };
}

function sharesCreate(shares: Record<number, number>) {
  return Object.entries(shares).map(([memberId, cents]) => ({
    memberId: Number(memberId),
    cents,
  }));
}

function revalidateMoney() {
  revalidatePath("/expenses");
  revalidatePath("/balances");
  revalidatePath("/stats");
  revalidatePath("/");
}

export async function addExpense(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireMember();
  const parsed = await parseExpenseForm(formData, me.id);
  if ("error" in parsed) return parsed;
  const { title, category, totalCents, paidById, date, shares } = parsed.data;

  const created = await prisma.expense.create({
    select: NOTICE_SELECT,
    data: {
      title,
      category,
      amountCents: totalCents,
      paidById,
      createdById: me.id,
      ...(date ? { date } : {}),
      shares: { create: sharesCreate(shares) },
    },
  });

  const payerName =
    paidById === me.id
      ? me.name
      : ((await getMembers()).find((m) => m.id === paidById)?.name ?? "Someone");
  notifyLater(expenseNotices(created, payerName));

  revalidateMoney();
  return { ok: true };
}

/** Who may change an expense: whoever entered it, and whoever paid it. */
function canEdit(expense: { paidById: number; createdById: number | null }, meId: number) {
  return expense.paidById === meId || expense.createdById === meId;
}

export async function updateExpense(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireMember();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return { error: "That expense doesn't exist anymore." };

  const existing = await prisma.expense.findUnique({
    where: { id },
    select: {
      paidById: true,
      createdById: true,
      date: true,
      shares: { select: { memberId: true } },
    },
  });
  if (!existing) return { error: "That expense doesn't exist anymore." };
  if (!canEdit(existing, me.id)) {
    return { error: "Only the person who paid or entered it can change it 🔒" };
  }

  // Same day as before: keep the stored timestamp (and allow dates older than
  // the usual one-year window). A different day, including today, is a move.
  const keepDate = String(formData.get("date") ?? "") === berlinDayKey(existing.date);
  if (keepDate) formData.set("date", "");

  const parsed = await parseExpenseForm(formData, me.id);
  if ("error" in parsed) return parsed;
  const { title, category, totalCents, paidById, date, shares } = parsed.data;

  const updated = await prisma.$transaction(async (tx) => {
    await tx.expenseShare.deleteMany({ where: { expenseId: id } });
    return tx.expense.update({
      where: { id },
      select: NOTICE_SELECT,
      data: {
        title,
        category,
        amountCents: totalCents,
        paidById,
        ...(keepDate ? {} : { date: date ?? new Date() }),
        shares: { create: sharesCreate(shares) },
      },
    });
  });

  // Everyone who was in it before or is in it now hears about the change.
  const involved = new Set([
    ...existing.shares.map((s) => s.memberId),
    ...updated.shares.map((s) => s.memberId),
    existing.paidById,
    paidById,
  ]);
  notifyLater(expenseEditedNotices(updated, me.id, me.name, [...involved]));

  revalidateMoney();
  redirect("/expenses");
}

export async function deleteExpense(formData: FormData) {
  const me = await requireMember();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;

  const expense = await prisma.expense.findUnique({
    where: { id },
    select: {
      title: true,
      amountCents: true,
      paidById: true,
      createdById: true,
      shares: { select: { memberId: true } },
    },
  });
  if (!expense || !canEdit(expense, me.id)) return;

  await prisma.expense.delete({ where: { id } });

  const involved = new Set([expense.paidById, ...expense.shares.map((s) => s.memberId)]);
  involved.delete(me.id);
  notifyLater(
    [...involved].map(
      (memberId): NotificationInput => ({
        memberId,
        category: "money",
        title: `🗑️ ${expense.title} was deleted`,
        body: `${me.name} removed it (${formatCents(expense.amountCents)}). Balances are updated.`,
        url: "/expenses",
        dedupeKey: `expense-deleted:${id}`,
      })
    )
  );

  revalidateMoney();
}
