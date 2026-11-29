import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { getMembers } from "@/lib/data";
import { berlinDayKey, expenseDateBounds } from "@/lib/expenseDate";
import { Card } from "@/components/ui/Card";
import { AddExpenseForm } from "../../AddExpenseForm";

export default async function EditExpensePage(props: PageProps<"/expenses/[id]/edit">) {
  const me = await requireMember();
  const { id: rawId } = await props.params;
  const id = Number(rawId);
  if (!Number.isInteger(id)) notFound();

  const [expense, members] = await Promise.all([
    prisma.expense.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        category: true,
        amountCents: true,
        paidById: true,
        createdById: true,
        date: true,
        shares: { select: { memberId: true, cents: true } },
      },
    }),
    getMembers(),
  ]);
  if (!expense) notFound();

  const allowed = expense.paidById === me.id || expense.createdById === me.id;
  const bounds = expenseDateBounds();
  const dateKey = berlinDayKey(expense.date);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-extrabold">Edit expense ✏️</h1>
        <p className="font-semibold text-ink/60">
          Everyone in it gets a heads-up about the change.
        </p>
      </div>

      <Card className="p-4">
        {allowed ? (
          <AddExpenseForm
            members={members}
            meId={me.id}
            today={bounds.max}
            // An old expense can keep its own date even if it is older than
            // the usual one-year window.
            minDate={dateKey < bounds.min ? dateKey : bounds.min}
            initial={{
              id: expense.id,
              title: expense.title,
              category: expense.category,
              amountCents: expense.amountCents,
              paidById: expense.paidById,
              dateKey,
              shares: Object.fromEntries(expense.shares.map((s) => [s.memberId, s.cents])),
            }}
          />
        ) : (
          <p className="font-semibold text-ink/70">
            🔒 Only the person who paid or entered &quot;{expense.title}&quot; can change it.
          </p>
        )}
      </Card>

      <Link href="/expenses" className="text-center font-display font-bold text-sky underline">
        ← Back to costs
      </Link>
    </div>
  );
}
