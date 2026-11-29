"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { addExpense, updateExpense } from "@/actions/expenses";
import { CATEGORIES } from "@/lib/categories";
import { parseEuroCents, formatCents, centsToInput, splitEvenCents } from "@/lib/money";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { AmountPreview } from "@/components/ui/AmountPreview";

type MemberOption = {
  id: number;
  name: string;
  emoji: string;
  colorHex: string;
  isAway: boolean;
};

/** An existing expense, when the form is used to edit one. */
export type ExpenseInitial = {
  id: number;
  title: string;
  category: string;
  amountCents: number;
  paidById: number;
  dateKey: string; // "YYYY-MM-DD" in Berlin
  shares: Record<number, number>;
};

type FormState = { error?: string; ok?: boolean };

const cents = (s: string) => {
  const c = parseEuroCents(s);
  return Number.isFinite(c) ? c : 0;
};

/** Was this split the plain even split? Then edit it as one. */
function isEvenSplit(initial: ExpenseInitial) {
  const ids = Object.keys(initial.shares).map(Number);
  const even = splitEvenCents(initial.amountCents, ids, initial.paidById);
  return ids.every((id) => even[id] === initial.shares[id]);
}

export function AddExpenseForm({
  members,
  meId,
  today,
  minDate,
  initial,
}: {
  members: MemberOption[];
  meId: number;
  today: string;
  minDate: string;
  initial?: ExpenseInitial;
}) {
  const editing = !!initial;
  const startCustom = initial ? !isEvenSplit(initial) : false;
  const defaultSplit = () => members.filter((m) => !m.isAway).map((m) => m.id);

  const [title, setTitle] = useState(initial?.title ?? "");
  const [amount, setAmount] = useState(initial ? centsToInput(initial.amountCents) : "");
  const [date, setDate] = useState(initial?.dateKey ?? today);
  const [paidById, setPaidById] = useState(initial?.paidById ?? meId);
  const [splitWith, setSplitWith] = useState<number[]>(() =>
    initial ? Object.keys(initial.shares).map(Number) : defaultSplit()
  );
  const [customMode, setCustomMode] = useState(startCustom);
  const [shares, setShares] = useState<Record<number, string>>(() =>
    initial && startCustom
      ? Object.fromEntries(
          Object.entries(initial.shares).map(([id, c]) => [id, centsToInput(c)])
        )
      : {}
  );

  const reset = () => {
    setTitle("");
    setAmount("");
    setDate(today);
    setPaidById(meId);
    setSplitWith(defaultSplit());
    setCustomMode(false);
    setShares({});
  };

  const [state, formAction, pending] = useActionState(
    editing
      ? updateExpense
      : async (prev: FormState, formData: FormData) => {
          const result = await addExpense(prev, formData);
          if (result.ok) reset();
          return result;
        },
    {} as FormState
  );

  const toggleMember = (id: number) => {
    setSplitWith((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
    setShares((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const enableCustom = () => {
    const even = splitEvenCents(cents(amount), splitWith, paidById);
    setShares(
      Object.fromEntries(splitWith.map((id) => [id, centsToInput(even[id] ?? 0)]))
    );
    setCustomMode(true);
  };

  const enteredCents = splitWith.reduce((sum, id) => sum + cents(shares[id] ?? ""), 0);
  const targetCents = cents(amount);
  const leftCents = targetCents - enteredCents;

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="mode" value={customMode ? "custom" : "equal"} />
      {initial && <input type="hidden" name="id" value={initial.id} />}
      <Input
        name="title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="What did you buy?"
        maxLength={80}
        required
      />
      <div className="flex gap-3">
        <Select name="category" defaultValue={initial?.category ?? "Groceries"}>
          {CATEGORIES.map((c) => (
            <option key={c.name} value={c.name}>
              {c.emoji} {c.name}
            </option>
          ))}
        </Select>
        <div className="flex max-w-32 flex-col items-end gap-0.5">
          <Input
            name="amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0,00 €"
            className="text-right"
            aria-label="Amount"
            required
          />
          <AmountPreview value={amount} />
        </div>
      </div>
      <Select
        name="paidById"
        value={paidById}
        onChange={(e) => setPaidById(Number(e.target.value))}
        aria-label="Paid by"
      >
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.emoji} Paid by {m.name}
          </option>
        ))}
      </Select>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-ink/50">Split with:</span>
          {!customMode ? (
            <button
              type="button"
              onClick={enableCustom}
              className="text-xs font-bold text-sky underline"
            >
              ✏️ Split unevenly
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCustomMode(false);
                setShares({});
              }}
              className="text-xs font-bold text-sky underline"
            >
              Split equally instead
            </button>
          )}
        </div>

        {!customMode ? (
          <div className="flex flex-wrap gap-2">
            {members.map((m) => {
              const checked = splitWith.includes(m.id);
              return (
                <label
                  key={m.id}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-full border-2 px-3 py-1.5 text-sm font-bold transition-all active:scale-95 ${
                    checked
                      ? "border-ink shadow-sticker-sm"
                      : "border-ink/20 opacity-50"
                  }`}
                  style={checked ? { backgroundColor: m.colorHex } : undefined}
                >
                  <input
                    type="checkbox"
                    name="splitWith"
                    value={m.id}
                    checked={checked}
                    onChange={() => toggleMember(m.id)}
                    className="sr-only"
                  />
                  {m.emoji} {m.name}
                  {m.isAway && " 🌴"}
                </label>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-blob border-2 border-ink bg-cream p-3">
            {splitWith.map((id) => {
              const m = members.find((x) => x.id === id);
              if (!m) return null;
              return (
                <div key={id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleMember(id)}
                    className="flex items-center gap-1.5 rounded-full border-2 border-ink px-2 py-1 text-xs font-bold"
                    style={{ backgroundColor: m.colorHex }}
                    aria-label={`Remove ${m.name}`}
                  >
                    {m.emoji} {m.name} ✕
                  </button>
                  <Input
                    name={`share_${id}`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={shares[id] ?? ""}
                    onChange={(e) =>
                      setShares((prev) => ({ ...prev, [id]: e.target.value }))
                    }
                    className="max-w-24 text-right"
                    aria-label={`${m.name}'s share`}
                  />
                </div>
              );
            })}
            {splitWith.length < members.length && (
              <div className="flex flex-wrap gap-1.5">
                {members
                  .filter((m) => !splitWith.includes(m.id))
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleMember(m.id)}
                      className="rounded-full border-2 border-ink/30 px-2 py-1 text-xs font-bold opacity-60"
                    >
                      + {m.emoji} {m.name}
                    </button>
                  ))}
              </div>
            )}
            <p
              className={`text-xs font-bold ${
                leftCents === 0 ? "text-mint-dark" : "text-coral"
              }`}
            >
              {formatCents(enteredCents)} of {formatCents(targetCents)}
              {leftCents > 0 && ` · ${formatCents(leftCents)} still to assign`}
              {leftCents < 0 && ` · ${formatCents(-leftCents)} too much`}
            </p>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <Input
          name="date"
          type="date"
          value={date}
          min={minDate}
          max={today}
          onChange={(e) => setDate(e.target.value)}
          className="flex-1"
          aria-label="Date"
        />
        {editing && (
          <Link href="/expenses" className="font-display text-sm font-bold text-ink/60 underline">
            Cancel
          </Link>
        )}
        <Button type="submit" variant="coral" disabled={pending}>
          {pending ? "..." : editing ? "Save changes" : "Add!"}
        </Button>
      </div>

      {state.error && (
        <p className="animate-wiggle text-center font-bold text-coral" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
