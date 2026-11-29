/**
 * The cleaning planner: who does which job in a given week.
 *
 * Pure and deterministic (same inputs, same plan), so every server instance
 * that creates a week agrees, and it can be simulated without a database.
 *
 * Rules, in order of importance:
 *  1. Nobody does the same job two weeks in a row, unless there is no other way.
 *  2. Fair workload over time. A job weighs as much as its number of subtasks.
 *     In every week someone was there, they owed an equal share of that week's
 *     work; what they actually did is subtracted. Weeks away cost nothing:
 *     you neither earn nor owe while you are not there. The plan that leaves
 *     everyone closest to zero (sum of squares) wins.
 *  3. Variety: prefer giving each person the job they did longest ago, which
 *     turns into a plain one-job-each rotation when everyone is home. Weighed
 *     against small fairness gaps (VARIETY_WEIGHT), never against a repeat.
 *  Ties go to the earlier member / task order.
 */

export type PlanTask = { id: number; order: number; weight: number };
export type PlanMember = { id: number; order: number };
/** One job in one past week (`week` = rotation index, 0 = first week). */
export type PlanHistoryRow = { week: number; taskId: number; memberId: number };

export type PlanInput = {
  week: number;
  tasks: PlanTask[];
  /** Members cleaning this week (not away, not blocked). Never empty. */
  present: PlanMember[];
  /** Everyone, present or not: debts are tracked for all of them. */
  members: PlanMember[];
  history: PlanHistoryRow[];
  /** Jobs already handed out this week; only the rest are planned. */
  fixed?: Map<number, number>;
};

const REPEAT_PENALTY = 1e12;
/**
 * How much variety counts against fairness, in squared subtasks. Simulated on
 * the flat's jobs: from 1 to 4 everyone home gives a clean rotation (each job
 * once every 4 weeks) at the best possible fairness; above ~8 fairness slips.
 */
const VARIETY_WEIGHT = 2;
/** Above this many combinations the exhaustive search is replaced by a greedy
 * planner (still deterministic, just not guaranteed optimal). */
const MAX_COMBINATIONS = 200_000;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Scale making every "share = work / people present" an integer. */
function shareScale(n: number) {
  let l = 1;
  for (let i = 2; i <= n; i++) l = (l * i) / gcd(l, i);
  return l;
}

/**
 * Per member: how much work they are behind (+) or ahead (-) of an equal
 * share, over every week they were present, in units of 1/scale subtasks.
 * Presence in a past week is read from the plan itself: there are at least as
 * many jobs as people, so everyone who was home had at least one job.
 */
export function workloadDebts(
  history: PlanHistoryRow[],
  weightOf: Map<number, number>,
  memberIds: number[],
  scale: number
): Map<number, number> {
  const debt = new Map(memberIds.map((id) => [id, 0]));
  const byWeek = new Map<number, PlanHistoryRow[]>();
  for (const row of history) byWeek.set(row.week, [...(byWeek.get(row.week) ?? []), row]);

  for (const rows of byWeek.values()) {
    const presentIds = [...new Set(rows.map((r) => r.memberId))];
    const total = rows.reduce((s, r) => s + (weightOf.get(r.taskId) ?? 0), 0);
    const share = (total * scale) / presentIds.length; // integer by choice of scale
    for (const id of presentIds) debt.set(id, (debt.get(id) ?? 0) + share);
    for (const r of rows) {
      debt.set(r.memberId, (debt.get(r.memberId) ?? 0) - (weightOf.get(r.taskId) ?? 0) * scale);
    }
  }
  return debt;
}

export function planWeek(input: PlanInput): Map<number, number> {
  const { week, present, members } = input;
  const fixed = input.fixed ?? new Map<number, number>();
  const tasks = [...input.tasks].sort((a, b) => a.order - b.order || a.id - b.id);
  const people = [...present].sort((a, b) => a.order - b.order || a.id - b.id);
  const result = new Map(fixed);
  const free = tasks.filter((t) => !fixed.has(t.id));
  if (free.length === 0 || people.length === 0) return result;

  const weightOf = new Map(tasks.map((t) => [t.id, t.weight]));
  const scale = shareScale(Math.max(members.length, people.length));
  const history = input.history.filter((r) => r.week < week);
  const debt = workloadDebts(
    history,
    weightOf,
    [...new Set([...members.map((m) => m.id), ...people.map((m) => m.id)])],
    scale
  );

  // This week's equal share for everyone present, against what is already fixed.
  const weekTotal = tasks.reduce((s, t) => s + t.weight, 0);
  const share = (weekTotal * scale) / people.length;
  const baseLoad = new Map(people.map((p) => [p.id, 0]));
  for (const [taskId, memberId] of fixed) {
    if (baseLoad.has(memberId)) {
      baseLoad.set(memberId, baseLoad.get(memberId)! + (weightOf.get(taskId) ?? 0) * scale);
    }
  }

  // Who did what, and when they last did each job.
  const lastWeekTask = new Map<number, Set<number>>(); // memberId -> taskIds
  const lastDone = new Map<string, number>(); // `${memberId}:${taskId}` -> week
  for (const r of history) {
    if (r.week === week - 1) {
      lastWeekTask.set(r.memberId, (lastWeekTask.get(r.memberId) ?? new Set()).add(r.taskId));
    }
    const key = `${r.memberId}:${r.taskId}`;
    if ((lastDone.get(key) ?? -Infinity) < r.week) lastDone.set(key, r.week);
  }
  const cycle = tasks.length;
  const varietyUnit = VARIETY_WEIGHT * scale * scale;

  /** Cost of giving `task` to `member`, apart from fairness. */
  const pairCost = (taskId: number, memberId: number) => {
    let cost = 0;
    if (lastWeekTask.get(memberId)?.has(taskId)) cost += REPEAT_PENALTY;
    const last = lastDone.get(`${memberId}:${taskId}`);
    if (last !== undefined) cost += Math.max(0, cycle - (week - last)) * varietyUnit;
    return cost;
  };

  // Each person present gets at least one job when there are enough jobs, and
  // at most one when there are not: nobody doubles up while someone is idle.
  const alreadyHasJob = new Set([...fixed.values()]);
  const needJob = people.filter((p) => !alreadyHasJob.has(p.id));
  const maxPerPerson = people.length > tasks.length ? 1 : Infinity;

  const load = new Map(baseLoad);
  const count = new Map(people.map((p) => [p.id, 0]));
  for (const id of alreadyHasJob) if (count.has(id)) count.set(id, 1);

  /** Fairness impact of giving `weight` to `memberId` right now. */
  const fairnessDelta = (memberId: number, weight: number) => {
    const d = (debt.get(memberId) ?? 0) + share - load.get(memberId)!;
    return (d - weight * scale) ** 2 - d * d;
  };

  if (Math.pow(people.length, free.length) > MAX_COMBINATIONS) {
    // Too many combinations for an exhaustive search: deterministic greedy
    // fallback, heaviest job first. pairCost still makes a repeat last-resort.
    const ordered = [...free].sort(
      (a, b) => b.weight - a.weight || a.order - b.order || a.id - b.id
    );
    const assigned = new Map<number, number>();
    const mustGiveEveryoneAJob = needJob.length <= free.length;
    for (let i = 0; i < ordered.length; i++) {
      const task = ordered[i];
      const candidates = people.filter((p) => count.get(p.id)! < maxPerPerson);
      if (candidates.length === 0) break;
      const withoutJob = candidates.filter((p) => count.get(p.id) === 0);
      const pool =
        mustGiveEveryoneAJob &&
        withoutJob.length > 0 &&
        ordered.length - i <= withoutJob.length
          ? withoutJob
          : candidates;
      let pick = pool[0];
      let pickCost = Infinity;
      for (const p of pool) {
        const cost = pairCost(task.id, p.id) + fairnessDelta(p.id, task.weight);
        if (cost < pickCost) {
          pickCost = cost;
          pick = p;
        }
      }
      assigned.set(task.id, pick.id);
      load.set(pick.id, load.get(pick.id)! + task.weight * scale);
      count.set(pick.id, count.get(pick.id)! + 1);
    }
    for (const task of free) {
      const memberId = assigned.get(task.id);
      if (memberId !== undefined) result.set(task.id, memberId);
    }
    return result;
  }

  let best: number[] | null = null;
  let bestCost = Infinity;
  const choice: number[] = new Array(free.length);

  const search = (i: number, extra: number) => {
    if (extra >= bestCost) return; // pairCost never decreases, so prune
    if (i === free.length) {
      if (needJob.some((p) => count.get(p.id) === 0) && needJob.length <= free.length) return;
      let fairness = 0;
      for (const p of people) {
        const d = (debt.get(p.id) ?? 0) + share - load.get(p.id)!;
        fairness += d * d;
      }
      const cost = fairness + extra;
      if (cost < bestCost) {
        bestCost = cost;
        best = [...choice];
      }
      return;
    }
    const task = free[i];
    for (let j = 0; j < people.length; j++) {
      const p = people[j];
      if (count.get(p.id)! >= maxPerPerson) continue;
      choice[i] = j;
      load.set(p.id, load.get(p.id)! + task.weight * scale);
      count.set(p.id, count.get(p.id)! + 1);
      search(i + 1, extra + pairCost(task.id, p.id));
      load.set(p.id, load.get(p.id)! - task.weight * scale);
      count.set(p.id, count.get(p.id)! - 1);
    }
  };
  search(0, 0);

  const picked = best as number[] | null;
  if (picked) free.forEach((t, i) => result.set(t.id, people[picked[i]].id));
  return result;
}

/**
 * Who should take over `taskIds` mid-week from someone who just left. Each
 * job goes to the present member with the least work this week, then the one
 * most behind on fairness, then member order. Heaviest job first.
 */
export function pickCovers(input: {
  taskIds: number[];
  tasks: PlanTask[];
  /** Present members, excluding the one leaving. */
  present: PlanMember[];
  members: PlanMember[];
  history: PlanHistoryRow[];
  week: number;
  /** This week's assignments that stay as they are (taskId -> memberId). */
  current: Map<number, number>;
}): Map<number, number> {
  const weightOf = new Map(input.tasks.map((t) => [t.id, t.weight]));
  const scale = shareScale(Math.max(input.members.length, 1));
  const debt = workloadDebts(
    input.history.filter((r) => r.week < input.week),
    weightOf,
    input.members.map((m) => m.id),
    scale
  );
  const load = new Map(input.present.map((p) => [p.id, 0]));
  for (const [taskId, memberId] of input.current) {
    if (load.has(memberId)) load.set(memberId, load.get(memberId)! + (weightOf.get(taskId) ?? 0));
  }

  const out = new Map<number, number>();
  const ordered = [...input.taskIds].sort(
    (a, b) => (weightOf.get(b) ?? 0) - (weightOf.get(a) ?? 0) || a - b
  );
  for (const taskId of ordered) {
    const pick = [...input.present].sort(
      (a, b) =>
        load.get(a.id)! - load.get(b.id)! ||
        (debt.get(b.id) ?? 0) - (debt.get(a.id) ?? 0) ||
        a.order - b.order
    )[0];
    if (!pick) break;
    out.set(taskId, pick.id);
    load.set(pick.id, load.get(pick.id)! + (weightOf.get(taskId) ?? 0));
  }
  return out;
}
