"use client";

import { useActionState, useState } from "react";
import { recordPayment } from "@/actions/payments";
import { parseEuroCents, formatCents, centsToInput } from "@/lib/money";
import { Input } from "@/components/ui/Input";
import { AmountPreview } from "@/components/ui/AmountPreview";

/** "I paid this" for one settle-up suggestion, with an overpay warning. */
export function SettleForm({
  toId,
  toName,
  suggestedCents,
}: {
  toId: number;
  toName: string;
  suggestedCents: number;
}) {
  const [amount, setAmount] = useState(centsToInput(suggestedCents));
  const [state, formAction, pending] = useActionState(recordPayment, {});
  const cents = parseEuroCents(amount);
  const overBy = Number.isFinite(cents) ? cents - suggestedCents : 0;

  return (
    <form action={formAction} className="flex flex-col gap-1">
      <input type="hidden" name="toId" value={toId} />
      <div className="flex items-start gap-2">
        <div className="flex max-w-28 flex-col items-end gap-0.5">
          <Input
            name="amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="text-right"
            aria-label={`Amount paid to ${toName}`}
          />
          <AmountPreview value={amount} />
        </div>
        <button
          type="submit"
          disabled={pending}
          className="flex-1 rounded-full border-2 border-ink bg-mint px-4 py-2 font-display text-sm font-bold shadow-sticker-sm transition-all hover:-translate-y-0.5 active:scale-95 active:shadow-none disabled:opacity-60"
        >
          {pending ? "..." : "I paid this! ✓"}
        </button>
      </div>
      {overBy > 0 && (
        <p className="text-xs font-bold text-coral">
          That&apos;s {formatCents(overBy)} more than you owe {toName}, so they&apos;d end up
          owing you.
        </p>
      )}
      {state.error && <p className="text-xs font-bold text-coral">{state.error}</p>}
      <p className="text-xs font-semibold text-ink/40">
        {toName} confirms once it arrives. Until then it shows as pending.
      </p>
    </form>
  );
}
