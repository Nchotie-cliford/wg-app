"use client";

import { parseEuroCents, formatCents } from "@/lib/money";

/**
 * Shows how an amount input will be read, e.g. "1.200" -> "= 1.200,00 €",
 * so a German thousands dot can never silently turn into a decimal point.
 */
export function AmountPreview({ value }: { value: string }) {
  if (value.trim() === "") return <span className="h-4" aria-hidden />;
  const cents = parseEuroCents(value);
  if (!Number.isFinite(cents)) {
    return (
      <span className="text-xs font-bold text-coral" aria-live="polite">
        Try 12,50
      </span>
    );
  }
  return (
    <span className="text-xs font-bold text-ink/50" aria-live="polite">
      = {formatCents(cents)}
    </span>
  );
}
