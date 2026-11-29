import test from "node:test";
import assert from "node:assert/strict";
import {
  planWeek,
  pickCovers,
  workloadDebts,
  type PlanMember,
  type PlanTask,
} from "../src/lib/rotation";

const task = (id: number, weight = 1): PlanTask => ({ id, order: id, weight });
const person = (id: number): PlanMember => ({ id, order: id });

const tasks4 = [task(1), task(2), task(3), task(4)];
const people4 = [person(1), person(2), person(3), person(4)];

test("workloadDebts gives every present member an equal share of the week", () => {
  const weightOf = new Map([
    [1, 2],
    [2, 1],
  ]);
  const debt = workloadDebts(
    [
      { week: 0, taskId: 1, memberId: 1 },
      { week: 0, taskId: 2, memberId: 2 },
    ],
    weightOf,
    [1, 2],
    2
  );
  // Week total 3, two people -> 3 each; member 1 did 2, member 2 did 1.
  assert.equal(debt.get(1), -1);
  assert.equal(debt.get(2), 1);
});

test("planWeek gives each present member one job when jobs and people match", () => {
  const plan = planWeek({
    week: 0,
    tasks: tasks4,
    present: people4,
    members: people4,
    history: [],
  });
  assert.deepEqual([...plan.keys()].sort((a, b) => a - b), [1, 2, 3, 4]);
  assert.deepEqual([...plan.values()].sort((a, b) => a - b), [1, 2, 3, 4]);
});

test("planWeek avoids giving anyone the same job as last week", () => {
  const history = [1, 2, 3, 4].map((id) => ({ week: 0, taskId: id, memberId: id }));
  const plan = planWeek({
    week: 1,
    tasks: tasks4,
    present: people4,
    members: people4,
    history,
  });
  for (const [taskId, memberId] of plan) {
    assert.notEqual(taskId, memberId, `member ${memberId} repeated task ${taskId}`);
  }
});

test("planWeek leaves away members out and still covers every job", () => {
  const present = [person(1), person(2), person(3)];
  const plan = planWeek({
    week: 0,
    tasks: tasks4,
    present,
    members: people4,
    history: [],
  });
  assert.equal(plan.size, 4);
  assert.ok(![...plan.values()].includes(4));
  assert.deepEqual(
    [...plan.values()].filter((id) => id === 1 || id === 2 || id === 3).length,
    4
  );
});

test("planWeek never doubles up while someone is idle", () => {
  const tasks3 = [task(1), task(2), task(3)];
  const plan = planWeek({
    week: 0,
    tasks: tasks3,
    present: people4,
    members: people4,
    history: [],
  });
  assert.equal(plan.size, 3);
  assert.equal(new Set(plan.values()).size, 3);
});

test("planWeek has a deterministic greedy fallback for big flats", () => {
  const tasks8 = Array.from({ length: 8 }, (_, i) => task(i + 1));
  const people8 = Array.from({ length: 8 }, (_, i) => person(i + 1));
  const a = planWeek({ week: 0, tasks: tasks8, present: people8, members: people8, history: [] });
  const b = planWeek({ week: 0, tasks: tasks8, present: people8, members: people8, history: [] });

  assert.equal(a.size, 8);
  assert.deepEqual([...a.entries()], [...b.entries()]);
  assert.deepEqual([...a.values()].sort((x, y) => x - y), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("pickCovers favours the member with the least work this week", () => {
  const covers = pickCovers({
    taskIds: [1, 2],
    tasks: tasks4,
    present: [person(2), person(3)],
    members: people4,
    history: [],
    week: 5,
    current: new Map([[4, 2]]), // member 2 already has one job
  });
  assert.equal(covers.get(1), 3);
  assert.equal(covers.get(2), 2);
});
