import "server-only";
import { subWeeks } from "date-fns";
import { prisma } from "./prisma";
import { getCleaningTasks, getMembers } from "./data";
import { SAFE_MEMBER_SELECT } from "./members";
import type { SafeMember } from "./members";
import { ROTATION_START, currentWeekStart, rotationIndex, weekEnd } from "./week";
import { planWeek, pickCovers, type PlanHistoryRow, type PlanTask } from "./rotation";
import type { CleaningTaskWithSubtasks } from "./data";
import type { NotificationInput } from "./notify";

const WEEK_MS = 7 * 86_400_000;

/** A job weighs as much as its number of subtasks. */
function planTasks(tasks: CleaningTaskWithSubtasks[]): PlanTask[] {
  return tasks.map((t) => ({ id: t.id, order: t.order, weight: Math.max(1, t.subtasks.length) }));
}

/** Every assignment since launch, before `weekStart`, for the planner. */
async function loadHistory(beforeWeekStart: Date): Promise<PlanHistoryRow[]> {
  const rows = await prisma.cleaningWeek.findMany({
    where: { weekStart: { gte: ROTATION_START, lt: beforeWeekStart } },
    select: { weekStart: true, taskId: true, memberId: true },
  });
  return rows.map((r) => ({ week: rotationIndex(r.weekStart), taskId: r.taskId, memberId: r.memberId }));
}

/** Members cleaning in the week starting `weekStart`; everyone if nobody is. */
function presentMembers(members: SafeMember[], blockedIds: Set<number>) {
  const present = members.filter((m) => !m.isAway && !blockedIds.has(m.id));
  return present.length > 0 ? present : members;
}

export async function getBlockedMemberIds(weekStart: Date) {
  const blocks = await prisma.block.findMany({
    where: { startDate: { lte: weekEnd(weekStart) }, endDate: { gte: weekStart } },
    select: { memberId: true },
  });
  return new Set(blocks.map((b) => b.memberId));
}

export async function getWeekAssignments(date = new Date()) {
  const weekStart = currentWeekStart(date);
  const [tasks, members, blockedIds, existing] = await Promise.all([
    getCleaningTasks(),
    getMembers(),
    getBlockedMemberIds(weekStart),
    prisma.cleaningWeek.findMany({
      where: { weekStart },
      include: {
        task: { include: { subtasks: { orderBy: { order: "asc" } } } },
        member: { select: SAFE_MEMBER_SELECT },
        subtaskChecks: true,
      },
      orderBy: { task: { order: "asc" } },
    }),
  ]);

  // Fast path: on every load after the first one this week, everything
  // already exists, so skip straight to returning it (avoids ~4 extra
  // sequential round-trips on what is by far the common case).
  const isComplete = tasks.every((task) => {
    const week = existing.find((w) => w.taskId === task.id);
    return week && week.subtaskChecks.length === task.subtasks.length;
  });
  if (isComplete) {
    return { weekStart, assignments: existing, blockedIds };
  }

  // Plan only the jobs that don't exist yet; existing ones stay as they are.
  // The plan is deterministic, so two requests creating the week at the same
  // time compute the same thing and the upserts agree.
  const fixed = new Map(existing.map((w) => [w.taskId, w.memberId]));
  const plan = planWeek({
    week: rotationIndex(weekStart),
    tasks: planTasks(tasks),
    present: presentMembers(members, blockedIds),
    members,
    history: await loadHistory(weekStart),
    fixed,
  });

  const weeks = await Promise.all(
    tasks.map((task) =>
      prisma.cleaningWeek.upsert({
        where: { weekStart_taskId: { weekStart, taskId: task.id } },
        update: {},
        create: { weekStart, taskId: task.id, memberId: plan.get(task.id)! },
      })
    )
  );
  const weekIdByTaskId = new Map(weeks.map((w) => [w.taskId, w.id]));

  const existingChecks = await prisma.subtaskCheck.findMany({
    where: { cleaningWeekId: { in: weeks.map((w) => w.id) } },
    select: { cleaningWeekId: true, subtaskId: true },
  });
  const existingKeys = new Set(
    existingChecks.map((c) => `${c.cleaningWeekId}:${c.subtaskId}`)
  );
  const missing = tasks.flatMap((task) => {
    const weekId = weekIdByTaskId.get(task.id)!;
    return task.subtasks
      .filter((s) => !existingKeys.has(`${weekId}:${s.id}`))
      .map((s) => ({ cleaningWeekId: weekId, subtaskId: s.id }));
  });
  if (missing.length > 0) {
    await prisma.subtaskCheck.createMany({
      data: missing,
      skipDuplicates: true,
    });
  }

  const assignments = await prisma.cleaningWeek.findMany({
    where: { weekStart },
    include: {
      task: { include: { subtasks: { orderBy: { order: "asc" } } } },
      member: { select: SAFE_MEMBER_SELECT },
      subtaskChecks: true,
    },
    orderBy: { task: { order: "asc" } },
  });
  return { weekStart, assignments, blockedIds };
}

export async function getPastWeeks(count = 4, date = new Date()) {
  const thisWeekStart = currentWeekStart(date);
  // Only look back `count` weeks (+1 buffer) instead of scanning all history,
  // and never before launch: pre-rotation weeks were test data.
  const lookback = subWeeks(thisWeekStart, count + 1);
  const from = lookback > ROTATION_START ? lookback : ROTATION_START;
  const rows = await prisma.cleaningWeek.findMany({
    where: { weekStart: { gte: from, lt: thisWeekStart } },
    include: { task: true, member: { select: SAFE_MEMBER_SELECT } },
    orderBy: [{ weekStart: "desc" }, { task: { order: "asc" } }],
  });
  const byWeek = new Map<number, typeof rows>();
  for (const row of rows) {
    const key = +row.weekStart;
    byWeek.set(key, [...(byWeek.get(key) ?? []), row]);
  }
  return [...byWeek.entries()]
    .sort((a, b) => b[0] - a[0])
    .slice(0, count)
    .map(([weekStart, weekRows]) => ({
      weekStart: new Date(weekStart),
      rows: weekRows,
    }));
}

export async function computeStreaks(members: SafeMember[], date = new Date()) {
  const thisWeekStart = currentWeekStart(date);
  const rows = await prisma.cleaningWeek.findMany({
    where: { weekStart: { gte: ROTATION_START, lt: thisWeekStart } },
    select: { weekStart: true, memberId: true, done: true },
    orderBy: { weekStart: "desc" },
  });
  const weekStarts = [...new Set(rows.map((r) => +r.weekStart))].sort(
    (a, b) => b - a
  );

  const streaks = new Map<number, number>();
  for (const member of members) {
    let streak = 0;
    for (const wt of weekStarts) {
      const weekRows = rows.filter(
        (r) => +r.weekStart === wt && r.memberId === member.id
      );
      // A week away neither breaks nor extends the streak.
      if (weekRows.length === 0) continue;
      if (weekRows.every((r) => r.done)) streak++;
      else break;
    }
    streaks.set(member.id, streak);
  }
  return streaks;
}

/**
 * Next week's plan if nothing changes before Thursday: the same planner, with
 * this week counted as history. Shown as a preview on the cleaning page.
 */
export async function previewNextWeek(weekStart: Date) {
  const nextWeekStart = new Date(weekStart.getTime() + WEEK_MS);
  const [tasks, members, blockedIds, history] = await Promise.all([
    getCleaningTasks(),
    getMembers(),
    getBlockedMemberIds(nextWeekStart),
    loadHistory(nextWeekStart),
  ]);
  const plan = planWeek({
    week: rotationIndex(nextWeekStart),
    tasks: planTasks(tasks),
    present: presentMembers(members, blockedIds),
    members,
    history,
  });
  const byId = new Map(members.map((m) => [m.id, m]));
  return {
    nextWeekStart,
    blockedIds,
    rows: tasks.map((task) => ({ task, member: byId.get(plan.get(task.id)!)! })),
  };
}

/**
 * Someone just went away or blocked out (part of) this week: their unfinished
 * jobs move to whoever has the least to do, and each new person is told.
 * Finished jobs stay with the person who did them. Ticked subtasks carry over.
 * Returns the notices for the new people; send them with notifyLater().
 */
export async function handOverCurrentWeek(
  leaverId: number,
  now = new Date()
): Promise<{ moved: number; notices: NotificationInput[] }> {
  const weekStart = currentWeekStart(now);
  const [tasks, members, blockedIds, rows] = await Promise.all([
    getCleaningTasks(),
    getMembers(),
    getBlockedMemberIds(weekStart),
    prisma.cleaningWeek.findMany({
      where: { weekStart },
      select: { id: true, taskId: true, memberId: true, done: true },
    }),
  ]);
  const leaving = rows.filter((r) => r.memberId === leaverId && !r.done);
  if (leaving.length === 0) return { moved: 0, notices: [] };

  const present = members.filter(
    (m) => m.id !== leaverId && !m.isAway && !blockedIds.has(m.id)
  );
  if (present.length === 0) return { moved: 0, notices: [] };

  const covers = pickCovers({
    taskIds: leaving.map((r) => r.taskId),
    tasks: planTasks(tasks),
    present,
    members,
    history: await loadHistory(weekStart),
    week: rotationIndex(weekStart),
    current: new Map(rows.filter((r) => r.memberId !== leaverId).map((r) => [r.taskId, r.memberId])),
  });

  const leaverName = members.find((m) => m.id === leaverId)?.name ?? "A flatmate";
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const notices: NotificationInput[] = [];
  let moved = 0;
  for (const row of leaving) {
    const to = covers.get(row.taskId);
    if (to === undefined) continue;
    // Conditional: only if it is still theirs and still unfinished.
    const { count } = await prisma.cleaningWeek.updateMany({
      where: { id: row.id, memberId: leaverId, done: false },
      data: { memberId: to },
    });
    if (count === 0) continue;
    moved++;
    const task = taskById.get(row.taskId);
    if (!task) continue;
    notices.push({
      memberId: to,
      category: "cleaning",
      title: `🙌 You're covering ${task.name} this week`,
      body: `${leaverName} is away, so ${task.emoji} ${task.name} is yours until Wednesday night. It counts towards your fair share.`,
      url: "/cleaning",
      dedupeKey: `clean-cover:${weekStart.toISOString().slice(0, 10)}:${task.id}:${to}`,
    });
  }
  return { moved, notices };
}
