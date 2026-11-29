"use client";

import { useState } from "react";
import type { SafeMember } from "@/lib/members";
import type { MonthGroup } from "@/lib/balances";
import { formatCents } from "@/lib/money";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";

/**
 * Who spent what on the flat, per calendar month: each person's share of that
 * month's expenses, and what they paid out of pocket. Settle-up payments are
 * not in here; they are about the running balance, not about one month.
 */
export function MonthlyLedger({
  months,
  members,
}: {
  months: MonthGroup[];
  members: SafeMember[];
}) {
  const [open, setOpen] = useState(false);
  if (months.length === 0) return null;

  return (
    <Card className="p-4">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between"
        aria-expanded={open}
      >
        <h2 className="font-display text-lg font-bold">
          📜 Monthly spending{" "}
          <span className="text-sm font-semibold text-ink/50">(last {months.length})</span>
        </h2>
        <span className="font-display font-bold text-ink/40">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="animate-pop-in mt-3 flex flex-col gap-4">
          {months.map((month) => (
            <div
              key={month.key}
              className="flex flex-col gap-2 rounded-blob border-2 border-ink bg-cream p-3"
            >
              <div className="flex items-center justify-between">
                <span className="font-display font-bold">{month.label}</span>
                <span className="text-xs font-semibold text-ink/50">
                  {formatCents(month.totalCents)} · {month.count} expense
                  {month.count === 1 ? "" : "s"}
                </span>
              </div>
              <div className="flex flex-col gap-1">
                {members.map((m) => {
                  const share = month.shareCents[m.id] ?? 0;
                  const paid = month.paidCents[m.id] ?? 0;
                  if (share === 0 && paid === 0) return null;
                  return (
                    <div key={m.id} className="flex items-center gap-2 text-xs font-bold">
                      <Avatar member={m} size="sm" />
                      <span className="flex-1">{m.name}</span>
                      <span className="text-ink/60">paid {formatCents(paid)}</span>
                      <span className="w-24 text-right">share {formatCents(share)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
