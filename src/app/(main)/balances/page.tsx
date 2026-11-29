import Link from "next/link";
import { subMonths } from "date-fns";
import { prisma } from "@/lib/prisma";
import { requireMember, SAFE_MEMBER_SELECT } from "@/lib/session";
import { getMembers, getBalances } from "@/lib/data";
import { computeSettlements, groupByMonth } from "@/lib/balances";
import { formatCents } from "@/lib/money";
import { formatBerlinShortDay } from "@/lib/expenseDate";
import { confirmPayment, rejectPayment, deletePayment } from "@/actions/payments";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { ConfirmDeleteButton } from "@/components/ui/ConfirmDeleteButton";
import { MonthlyLedger } from "./MonthlyLedger";
import { SettleForm } from "./SettleForm";

const PAYMENT_SELECT = {
  id: true,
  fromId: true,
  toId: true,
  amountCents: true,
  createdAt: true,
  confirmedAt: true,
  from: { select: SAFE_MEMBER_SELECT },
  to: { select: SAFE_MEMBER_SELECT },
} as const;

const smallButton =
  "rounded-full border-2 border-ink px-3 py-1 font-display text-xs font-bold shadow-sticker-sm transition-all active:scale-95 active:shadow-none";

export default async function BalancesPage() {
  const me = await requireMember();
  const members = await getMembers();

  // A bounded window for the monthly history. One extra month is fetched so
  // the oldest month shown is complete in Berlin time.
  const historyFrom = subMonths(new Date(), 7);

  const [{ totalCents, balances }, pendingPayments, history, ledgerExpenses] =
    await Promise.all([
      getBalances(members),
      prisma.payment.findMany({
        where: { confirmedAt: null },
        select: PAYMENT_SELECT,
        orderBy: { createdAt: "asc" },
      }),
      prisma.payment.findMany({
        where: { confirmedAt: { not: null } },
        select: PAYMENT_SELECT,
        orderBy: { confirmedAt: "desc" },
        take: 50,
      }),
      prisma.expense.findMany({
        where: { date: { gte: historyFrom } },
        select: {
          id: true,
          amountCents: true,
          paidById: true,
          date: true,
          shares: { select: { memberId: true, cents: true } },
        },
      }),
    ]);

  // Suggestions treat pending payments as done, so nobody pays twice.
  const settlements = computeSettlements(
    balances.map((b) => ({ member: b.member, netCents: b.projectedNetCents }))
  );
  const months = groupByMonth(ledgerExpenses, 6);
  const toConfirm = pendingPayments.filter((p) => p.toId === me.id);
  const othersPending = pendingPayments.filter((p) => p.toId !== me.id);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-extrabold">Balances ⚖️</h1>
        <p className="font-semibold text-ink/60">Total spent: {formatCents(totalCents)}</p>
      </div>

      {toConfirm.length > 0 && (
        <Card className="animate-pop-in border-sunny p-4">
          <h2 className="mb-3 font-display text-lg font-bold">Did this arrive? 📬</h2>
          <div className="flex flex-col gap-3">
            {toConfirm.map((p) => (
              <div
                key={p.id}
                className="flex flex-col gap-2 rounded-blob border-2 border-ink bg-cream p-3"
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Avatar member={p.from} size="sm" />
                  <span className="flex-1">
                    {p.from.name} says they paid you{" "}
                    <span className="font-display font-bold">{formatCents(p.amountCents)}</span>
                    <span className="text-ink/50"> · {formatBerlinShortDay(p.createdAt)}</span>
                  </span>
                </div>
                <div className="flex justify-end gap-2">
                  <form action={rejectPayment}>
                    <input type="hidden" name="id" value={p.id} />
                    <button type="submit" className={`${smallButton} bg-white`}>
                      Not received
                    </button>
                  </form>
                  <form action={confirmPayment}>
                    <input type="hidden" name="id" value={p.id} />
                    <button type="submit" className={`${smallButton} bg-mint`}>
                      Got it ✓
                    </button>
                  </form>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="flex flex-col gap-3">
        {balances.map((b) => (
          <Card key={b.member.id} className="animate-pop-in flex items-center gap-3 p-4">
            <Avatar member={b.member} />
            <span className="flex-1">
              <span className="block font-display font-bold">{b.member.name}</span>
              <span className="text-xs font-semibold text-ink/60">
                paid {formatCents(b.paidCents)}
                {b.projectedNetCents !== b.netCents && (
                  <>
                    {" "}
                    · after pending: {b.projectedNetCents > 0 ? "+" : ""}
                    {formatCents(b.projectedNetCents)}
                  </>
                )}
              </span>
            </span>
            <span
              className={`rounded-full border-2 border-ink px-3 py-1 font-display font-bold ${
                b.netCents >= 0 ? "bg-mint" : "bg-coral text-white"
              }`}
            >
              {b.netCents > 0 ? "+" : ""}
              {formatCents(b.netCents)}
            </span>
          </Card>
        ))}
      </div>

      <Card className="p-4">
        <h2 className="mb-3 font-display text-lg font-bold">Settle up 🤝</h2>
        {settlements.length === 0 ? (
          <EmptyState
            emoji="🎉"
            message={
              pendingPayments.length > 0
                ? "All square once the pending payments are confirmed!"
                : "All square, nobody owes anything!"
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            {settlements.map((s) => (
              <div
                key={`${s.from.id}-${s.to.id}`}
                className="flex flex-col gap-2 rounded-blob border-2 border-ink bg-cream p-3"
              >
                <div className="flex items-center gap-2">
                  <Avatar member={s.from} size="sm" />
                  <span className="text-sm font-bold">{s.from.name}</span>
                  <span className="flex-1 text-center font-display font-bold text-ink/60">
                    → {formatCents(s.amountCents)} →
                  </span>
                  <span className="text-sm font-bold">{s.to.name}</span>
                  <Avatar member={s.to} size="sm" />
                </div>
                {s.from.id === me.id && (
                  <SettleForm toId={s.to.id} toName={s.to.name} suggestedCents={s.amountCents} />
                )}
              </div>
            ))}
          </div>
        )}

        {othersPending.length > 0 && (
          <div className="mt-4 flex flex-col gap-2 border-t-2 border-dashed border-ink/20 pt-3">
            <span className="text-xs font-bold text-ink/50">Waiting for confirmation ⏳</span>
            {othersPending.map((p) => (
              <div key={p.id} className="flex items-center gap-2 text-sm font-semibold">
                <Avatar member={p.from} size="sm" />
                <span className="flex-1">
                  {p.from.name} → {p.to.name}
                  <span className="text-ink/50"> · {formatBerlinShortDay(p.createdAt)}</span>
                </span>
                <span className="font-display font-bold">{formatCents(p.amountCents)}</span>
                {p.fromId === me.id && (
                  <ConfirmDeleteButton
                    action={deletePayment}
                    hiddenName="id"
                    hiddenValue={p.id}
                    confirmMessage={`Cancel this ${formatCents(p.amountCents)} payment to ${p.to.name}?`}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {history.length > 0 && (
        <Card className="p-4">
          <h2 className="mb-3 font-display text-lg font-bold">Payment history 🧾</h2>
          <div className="flex flex-col gap-2">
            {history.map((p) => (
              <div key={p.id} className="flex items-center gap-2 text-sm font-semibold">
                <Avatar member={p.from} size="sm" />
                <span className="flex-1">
                  {p.from.name} paid {p.to.name}{" "}
                  <span className="text-ink/50">
                    · {formatBerlinShortDay(p.createdAt)} · confirmed ✓
                  </span>
                </span>
                <span className="font-display font-bold">{formatCents(p.amountCents)}</span>
                {p.toId === me.id && (
                  <ConfirmDeleteButton
                    action={deletePayment}
                    hiddenName="id"
                    hiddenValue={p.id}
                    confirmMessage={`Undo ${p.from.name}'s ${formatCents(p.amountCents)} payment? It stops counting in balances.`}
                  />
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      <MonthlyLedger months={months} members={members} />

      <Link href="/expenses" className="text-center font-display font-bold text-sky underline">
        ← Back to costs
      </Link>
    </div>
  );
}
