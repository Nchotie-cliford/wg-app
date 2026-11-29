import test from "node:test";
import assert from "node:assert/strict";
import {
  parseEuroCents,
  formatCents,
  centsToInput,
  splitEvenCents,
} from "../src/lib/money";

test("parseEuroCents reads German and international forms", () => {
  const cases: [string, number][] = [
    ["12,50", 1250],
    ["12.50", 1250],
    ["12,5", 1250],
    ["12", 1200],
    ["1.200", 120_000],
    ["1.200,00", 120_000],
    ["1 200", 120_000],
    ["1,200.00", 120_000],
    ["12,50 €", 1250],
    ["€12.50", 1250],
    ["12.50 EUR", 1250],
    ["12.345", 1_234_500],
    ["1.234.567,89", 123_456_789],
    ["0,05", 5],
    [",50", 50],
    [".50", 50],
    ["12.", 1200],
    ["+12", 1200],
  ];
  for (const [input, expected] of cases) {
    assert.equal(parseEuroCents(input), expected, JSON.stringify(input));
  }
});

test("parseEuroCents rejects ambiguous or invalid input", () => {
  for (const input of [
    "",
    ".",
    ",",
    "abc",
    "-12",
    "1,2,3",
    "1.2.3",
    "1.234,5.6",
    "1,200", // needs both separators; "1.200" is the German spelling
    "12.3456",
    "0.123", // leading zero can never start a thousands grouping
    "1.234.56",
  ]) {
    assert.ok(Number.isNaN(parseEuroCents(input)), JSON.stringify(input));
  }
});

test("formatCents shows euros and avoids negative zero", () => {
  assert.match(formatCents(123_456), /^1\.234,56\s€$/);
  assert.match(formatCents(-5), /^-0,05\s€$/);
  assert.match(formatCents(-0), /^0,00\s€$/);
});

test("formatCents refuses non-integer cents in development", () => {
  const env = process.env as Record<string, string | undefined>;
  const previous = env.NODE_ENV;
  env.NODE_ENV = "development";
  try {
    assert.throws(() => formatCents(1.5), /integer cents/);
  } finally {
    env.NODE_ENV = previous;
  }
});

test("centsToInput produces an editable German amount", () => {
  assert.equal(centsToInput(123_456), "1234,56");
  assert.equal(centsToInput(5), "0,05");
  assert.equal(centsToInput(-5), "-0,05");
});

test("splitEvenCents stays exact and puts the payer first", () => {
  assert.deepEqual(splitEvenCents(1000, [1, 2, 3], 2), { 2: 334, 1: 333, 3: 333 });
  assert.deepEqual(splitEvenCents(1, [2, 1], 2), { 2: 1, 1: 0 });
  assert.equal(Object.values(splitEvenCents(0, [1, 2], 1)).reduce((a, b) => a + b, 0), 0);
  assert.deepEqual(splitEvenCents(100, [], 1), {});
});

test("splitEvenCents also sums exactly for a negative total", () => {
  const shares = splitEvenCents(-101, [1, 2, 3, 4], 1);
  assert.equal(Object.values(shares).reduce((a, b) => a + b, 0), -101);
  assert.equal(Math.max(...Object.values(shares)) - Math.min(...Object.values(shares)), 1);
});
