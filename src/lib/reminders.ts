import "server-only";
import { prisma } from "./prisma";
import { getMembers, getBalances } from "./data";
import { getWeekAssignments, getBlockedMemberIds } from "./cleaning";
import { computeSettlements } from "./balances";
import { formatCents } from "./money";
import { currentWeekStart } from "./week";
import { notify, type NotificationInput } from "./notify";

/**
 * Scheduled notifications. Vercel Hobby runs each cron at most once a day and
 * up to ~59 min late, so there is one morning and one evening run, and each
 * notice is allowed on two consecutive days: if one day's run is skipped, the
 * next day catches up, and the dedupe keys stop it ever being sent twice.
 *
 *   morning  Thu/Fri  "New cleaning week" (current week)
 *   morning  Thu/Fri  "You missed X" + "X wasn't finished" (previous week)
 *   evening  Sun/Mon  "Halfway" reminder for unfinished jobs
 *   evening  Tue/Wed  "Last call" reminder for unfinished jobs
 *   evening  Sun/Mon  "You owe" nudge (balance below -5 €, pending payments count)
 */

type Weekday = "Sun" | "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat";

const berlinWeekday = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Berlin",
  weekday: "short",
});

export function flatWeekday(date: Date): Weekday {
  return berlinWeekday.format(date) as Weekday;
}

const DAY_MS = 86_400_000;
const OWE_THRESHOLD_CENTS = 500;
const INBOX_RETENTION_DAYS = 90;

const weekKey = (weekStart: Date) => weekStart.toISOString().slice(0, 10);

type SlotResult = { weekday: Weekday; sent: Record<string, number> };

export async function runMorningNotifications(now = new Date()): Promise<SlotResult> {
  const weekday = flatWeekday(now);
  const sent: Record<string, number> = {};

  if (weekday === "Thu" || weekday === "Fri") {
    sent.newWeek = await notify(await newWeekNotices(now));
    sent.missed = await notify(await missedNotices(now));
  }

  // Housekeeping: the inbox only needs recent history.
  await prisma.notification.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - INBOX_RETENTION_DAYS * DAY_MS) } },
  });

  return { weekday, sent };
}

export async function runEveningNotifications(now = new Date()): Promise<SlotResult> {
  const weekday = flatWeekday(now);
  const sent: Record<string, number> = {};

  if (weekday === "Sun" || weekday === "Mon") {
    sent.halfway = await notify(await unfinishedNotices(now, "halfway"));
    sent.owe = await notify(await oweNotices(now));
  }
  if (weekday === "Tue" || weekday === "Wed") {
    sent.lastCall = await notify(await unfinishedNotices(now, "lastCall"));
  }

  return { weekday, sent };
}

/* -------------------------------------------------------------------------- */
/*  Cleaning                                                                   */
/* -------------------------------------------------------------------------- */

/** Members who are not cleaning this week: away, or on a calendar block. */
async function excusedIds(weekStart: Date) {
  const [members, blocked] = await Promise.all([getMembers(), getBlockedMemberIds(weekStart)]);
  return new Set([...members.filter((m) => m.isAway).map((m) => m.id), ...blocked]);
}

export async function newWeekNotices(now: Date): Promise<NotificationInput[]> {
  // Also creates this week's assignments if nobody has opened the app yet.
  const { weekStart, assignments } = await getWeekAssignments(now);
  const excused = await excusedIds(weekStart);

  return assignments
    .filter((a) => !excused.has(a.memberId))
    .map((a) => ({
      memberId: a.memberId,
      category: "cleaning" as const,
      title: "🧽 New cleaning week!",
      body: `You've got ${a.task.emoji} ${a.task.name} this week (${a.task.subtasks.length} tasks). Done by Wednesday night.`,
      url: "/cleaning",
      dedupeKey: `clean-new:${weekKey(weekStart)}:${a.taskId}`,
    }));
}

export async function missedNotices(now: Date): Promise<NotificationInput[]> {
  const prevWeek = new Date(currentWeekStart(now).getTime() - 7 * DAY_MS);
  const [missed, members, excused] = await Promise.all([
    prisma.cleaningWeek.findMany({
      where: { weekStart: prevWeek, done: false },
      include: { task: true, member: { select: { id: true, name: true } } },
    }),
    getMembers(),
    excusedIds(prevWeek),
  ]);

  const out: NotificationInput[] = [];
  for (const row of missed) {
    if (excused.has(row.memberId)) continue;
    const key = `${weekKey(prevWeek)}:${row.taskId}`;
    out.push({
      memberId: row.memberId,
      category: "cleaning",
      title: `😬 You missed ${row.task.name} last week`,
      body: `${row.task.emoji} ${row.task.name} wasn't ticked off by Wednesday. Maybe catch up today?`,
      url: "/cleaning",
      dedupeKey: `clean-missed:${key}`,
    });
    for (const m of members) {
      if (m.id === row.memberId || m.isAway) continue;
      out.push({
        memberId: m.id,
        category: "cleaning",
        title: `🧹 ${row.task.name} wasn't finished last week`,
        body: `${row.member.name} didn't finish ${row.task.emoji} ${row.task.name} last week.`,
        url: "/cleaning",
        dedupeKey: `clean-missed-flat:${key}`,
      });
    }
  }
  return out;
}

export async function unfinishedNotices(
  now: Date,
  kind: "halfway" | "lastCall"
): Promise<NotificationInput[]> {
  const { weekStart, assignments } = await getWeekAssignments(now);
  const excused = await excusedIds(weekStart);

  return assignments
    .filter((a) => !a.done && !excused.has(a.memberId))
    .map((a) => {
      const total = a.subtaskChecks.length;
      const done = a.subtaskChecks.filter((c) => c.done).length;
      const progress = total > 0 ? `${done} of ${total} done` : "not done yet";
      return {
        memberId: a.memberId,
        category: "cleaning" as const,
        title:
          kind === "halfway"
            ? `⏳ ${a.task.name}: ${progress}`
            : `🚨 Last call: ${a.task.name}`,
        body:
          kind === "halfway"
            ? `Halfway through the week. ${a.task.emoji} ${a.task.name} is due Wednesday night.`
            : `${a.task.emoji} ${a.task.name} (${progress}) is due Wednesday night.`,
        url: "/cleaning",
        dedupeKey: `clean-${kind}:${weekKey(weekStart)}:${a.taskId}`,
      };
    });
}

/* -------------------------------------------------------------------------- */
/*  Money                                                                      */
/* -------------------------------------------------------------------------- */

export async function oweNotices(now: Date): Promise<NotificationInput[]> {
  const members = await getMembers();
  const { balances } = await getBalances(members);
  // Payments still waiting for confirmation count as made: no nagging
  // someone who already paid.
  const projected = balances.map((b) => ({ member: b.member, netCents: b.projectedNetCents }));
  const settlements = computeSettlements(projected);
  const week = weekKey(currentWeekStart(now));

  return projected
    .filter((b) => b.netCents < -OWE_THRESHOLD_CENTS)
    .map((b) => {
      const pay = settlements
        .filter((s) => s.from.id === b.member.id)
        .map((s) => `${s.to.name} ${formatCents(s.amountCents)}`)
        .join(", ");
      return {
        memberId: b.member.id,
        category: "money" as const,
        title: `🤝 You owe ${formatCents(-b.netCents)}`,
        body: pay ? `Settle up: ${pay}.` : "Open Balances to settle up.",
        url: "/balances",
        dedupeKey: `owe:${week}`,
      };
    });
}
