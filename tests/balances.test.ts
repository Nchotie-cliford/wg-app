import test from "node:test";
import assert from "node:assert/strict";
import {
  berlinMonthKey,
  computeSettlements,
  groupByMonth,
  type LedgerExpense,
} from "../src/lib/balances";
import type { SafeMember } from "../src/lib/members";

const member = (id: number): SafeMember => ({
  id,
  name: `Member ${id}`,
  emoji: "🙂",
  colorHex: "#000000",
  isAway: false,
  order: id,
});

/** Applies settlements to the nets and asserts everyone ends at zero. */
function applyAndCheck(nets: Map<number, number>, settlements: ReturnType<typeof computeSettlements>) {
  for (const s of settlements) {
    assert.ok(s.amountCents > 0);
    nets.set(s.from.id, nets.get(s.from.id)! + s.amountCents);
    nets.set(s.to.id, nets.get(s.to.id)! - s.amountCents);
  }
  for (const [id, net] of nets) assert.equal(net, 0, `member ${id} left at ${net}`);
}

test("computeSettlements is exact and leaves everyone at zero", () => {
  const input = [
    { id: 1, netCents: -1001 },
    { id: 2, netCents: -499 },
    { id: 3, netCents: 1200 },
    { id: 4, netCents: 300 },
  ];
  const nets = new Map(input.map((b) => [b.id, b.netCents]));
  const settlements = computeSettlements(
    input.map((b) => ({ member: member(b.id), netCents: b.netCents }))
  );
  applyAndCheck(nets, settlements);
  assert.ok(settlements.length <= input.length - 1);
});

test("computeSettlements handles a single cent and an all-square flat", () => {
  assert.deepEqual(computeSettlements([]), []);
  assert.deepEqual(
    computeSettlements([
      { member: member(1), netCents: 0 },
      { member: member(2), netCents: 0 },
    ]),
    []
  );

  const nets = new Map([
    [1, -1],
    [2, 1],
  ]);
  const settlements = computeSettlements([
    { member: member(1), netCents: -1 },
    { member: member(2), netCents: 1 },
  ]);
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0]!.amountCents, 1);
  applyAndCheck(nets, settlements);
});

test("computeSettlements breaks equal debts by member order", () => {
  const settlements = computeSettlements([
    { member: member(3), netCents: -100 },
    { member: member(1), netCents: -100 },
    { member: member(2), netCents: 100 },
    { member: member(4), netCents: 100 },
  ]);
  assert.deepEqual(
    settlements.map((s) => [s.from.id, s.to.id, s.amountCents]),
    [
      [1, 2, 100],
      [3, 4, 100],
    ]
  );
});

test("groupByMonth groups by the Berlin calendar month", () => {
  const expenses: LedgerExpense[] = [
    {
      id: 1,
      amountCents: 1000,
      paidById: 1,
      // 00:30 on 1 Nov in Berlin
      date: new Date("2026-10-31T23:30:00.000Z"),
      shares: [
        { memberId: 1, cents: 500 },
        { memberId: 2, cents: 500 },
      ],
    },
    {
      id: 2,
      amountCents: 2000,
      paidById: 2,
      date: new Date("2026-11-15T12:00:00.000Z"),
      shares: [
        { memberId: 1, cents: 1000 },
        { memberId: 2, cents: 1000 },
      ],
    },
    {
      id: 3,
      amountCents: 300,
      paidById: 1,
      // 00:30 on 1 Dec in Berlin
      date: new Date("2026-11-30T23:30:00.000Z"),
      shares: [{ memberId: 1, cents: 300 }],
    },
  ];

  assert.equal(berlinMonthKey(new Date("2026-10-31T23:30:00.000Z")), "2026-11");

  const months = groupByMonth(expenses, 6);
  assert.deepEqual(
    months.map((m) => m.key),
    ["2026-12", "2026-11"]
  );
  assert.equal(months[0]!.label, "December 2026");
  assert.equal(months[0]!.totalCents, 300);
  assert.equal(months[0]!.count, 1);
  assert.deepEqual(months[0]!.paidCents, { 1: 300 });
  assert.deepEqual(months[0]!.shareCents, { 1: 300 });

  assert.equal(months[1]!.totalCents, 3000);
  assert.equal(months[1]!.count, 2);
  assert.deepEqual(months[1]!.paidCents, { 1: 1000, 2: 2000 });
  assert.deepEqual(months[1]!.shareCents, { 1: 1500, 2: 1500 });

  assert.deepEqual(
    groupByMonth(expenses, 1).map((m) => m.key),
    ["2026-12"]
  );
});
