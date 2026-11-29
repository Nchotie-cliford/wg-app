import test from "node:test";
import assert from "node:assert/strict";
import {
  berlinDayKey,
  expenseDateBounds,
  expenseDateFromInput,
} from "../src/lib/expenseDate";

// 22:59 in Berlin, 29 Nov 2026.
const now = new Date("2026-11-29T21:59:00.000Z");

function dateOf(raw: string) {
  const result = expenseDateFromInput(raw, now);
  assert.ok("date" in result, raw);
  return result.date;
}

test("berlinDayKey uses the flat's time zone", () => {
  assert.equal(berlinDayKey(new Date("2026-10-31T23:30:00.000Z")), "2026-11-01");
  assert.equal(berlinDayKey(now), "2026-11-29");
});

test("empty or today means now", () => {
  assert.equal(dateOf(""), null);
  assert.equal(dateOf("2026-11-29"), null);
});

test("future days are rejected by calendar day, not by timestamp", () => {
  for (const raw of ["2026-11-30", "2026-12-01", "2027-01-01"]) {
    const result = expenseDateFromInput(raw, now);
    assert.ok("error" in result, raw);
  }
});

test("the one-year window matches the date picker bounds", () => {
  const bounds = expenseDateBounds(now);
  assert.equal(bounds.max, "2026-11-29");
  assert.equal(bounds.min, "2025-11-29");

  assert.equal(dateOf("2025-11-29")?.toISOString(), "2025-11-29T12:00:00.000Z");
  const tooOld = expenseDateFromInput("2025-11-28", now);
  assert.ok("error" in tooOld);
});

test("past days are stored at noon UTC and impossible dates fail", () => {
  assert.equal(dateOf("2026-11-28")?.toISOString(), "2026-11-28T12:00:00.000Z");
  for (const raw of ["2026-02-30", "2026-13-01", "2026-1-01", "tomorrow"]) {
    const result = expenseDateFromInput(raw, now);
    assert.ok("error" in result, raw);
  }
});
