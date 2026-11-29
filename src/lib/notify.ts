import "server-only";
import webpush from "web-push";
import { after } from "next/server";
import { prisma } from "./prisma";

export type NotificationCategory = "cleaning" | "money";

export type NotificationInput = {
  memberId: number;
  category: NotificationCategory;
  title: string;
  body: string;
  /** In-app path opened when the notification is tapped. */
  url: string;
  /**
   * Stable id for this notification *for this member*. Sending the same key
   * twice is a no-op, which makes every sender (crons included) idempotent.
   */
  dedupeKey: string;
};

/* -------------------------------------------------------------------------- */
/*  Web Push configuration                                                    */
/* -------------------------------------------------------------------------- */

let vapidReady: boolean | null = null;

/** Configures web-push from env once. False (push skipped) when keys are absent. */
function pushConfigured(): boolean {
  if (vapidReady !== null) return vapidReady;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) {
    console.warn("[notify] VAPID_* env not set: inbox only, no push");
    vapidReady = false;
    return false;
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidReady = true;
  return true;
}

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY ?? null;
}

type PushTarget = { id: number; endpoint: string; p256dh: string; auth: string };

/**
 * Sends one payload to each of a member's devices. Subscriptions the push
 * service reports as gone (404/410: app uninstalled, permission revoked) are
 * deleted so they are not retried forever.
 */
async function pushToDevices(
  subs: PushTarget[],
  payload: { title: string; body: string; url: string; tag: string }
) {
  const json = JSON.stringify(payload);
  const gone: number[] = [];
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          json,
          { TTL: 60 * 60 * 24, urgency: "normal" }
        );
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(s.id);
        else console.warn("[notify] push failed", status ?? err);
      }
    })
  );
  if (gone.length > 0) {
    await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } });
  }
}

/* -------------------------------------------------------------------------- */
/*  notify                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Records notifications in the inbox and pushes the ones that are new.
 *
 * Rows whose (memberId, dedupeKey) already exist are skipped by the unique
 * index, and only the rows actually inserted are pushed, so calling this twice
 * with the same input notifies nobody twice. Returns how many were new.
 */
export async function notify(items: NotificationInput[]): Promise<number> {
  if (items.length === 0) return 0;

  const created = await prisma.notification.createManyAndReturn({
    data: items,
    skipDuplicates: true,
    select: { id: true, memberId: true, category: true, title: true, body: true, url: true },
  });
  if (created.length === 0 || !pushConfigured()) return created.length;

  const memberIds = [...new Set(created.map((n) => n.memberId))];
  const members = await prisma.member.findMany({
    where: { id: { in: memberIds } },
    select: {
      id: true,
      pushCleaning: true,
      pushMoney: true,
      pushSubscriptions: { select: { id: true, endpoint: true, p256dh: true, auth: true } },
    },
  });
  const byId = new Map(members.map((m) => [m.id, m]));

  await Promise.all(
    created.map((n) => {
      const m = byId.get(n.memberId);
      if (!m || m.pushSubscriptions.length === 0) return;
      const wanted = n.category === "cleaning" ? m.pushCleaning : m.pushMoney;
      if (!wanted) return;
      return pushToDevices(m.pushSubscriptions, {
        title: n.title,
        body: n.body,
        url: n.url,
        tag: `wg-${n.id}`,
      });
    })
  );
  return created.length;
}

/**
 * For Server Actions: send after the response is streamed, so the person
 * adding an expense never waits on push services. Failures are logged, never
 * surfaced to the action.
 */
export function notifyLater(items: NotificationInput[]) {
  if (items.length === 0) return;
  after(async () => {
    try {
      await notify(items);
    } catch (err) {
      console.error("[notify] failed", err);
    }
  });
}

/**
 * Pushes a new chat message to every other flatmate who wants chat pushes and
 * is not looking at the chat right now. Chat never goes to the inbox (the
 * chat itself is the record); all pushes share one tag so a busy evening
 * stacks into a single notification instead of dozens.
 */
export async function pushChatMessage(message: {
  id: number;
  authorId: number;
  authorName: string;
  body: string;
}, activeWithinMs: number): Promise<number> {
  if (!pushConfigured()) return 0;
  const activeSince = new Date(Date.now() - activeWithinMs);
  const members = await prisma.member.findMany({
    where: {
      id: { not: message.authorId },
      pushChat: true,
      // Not currently looking at the chat (never opened counts as away).
      OR: [{ chatSeenAt: null }, { chatSeenAt: { lt: activeSince } }],
      // Already read past this message (e.g. on another device): nothing new.
      chatLastReadId: { lt: message.id },
    },
    select: {
      pushSubscriptions: { select: { id: true, endpoint: true, p256dh: true, auth: true } },
    },
  });
  const text = message.body.length > 140 ? `${message.body.slice(0, 139)}…` : message.body;
  await Promise.all(
    members
      .filter((m) => m.pushSubscriptions.length > 0)
      .map((m) =>
        pushToDevices(m.pushSubscriptions, {
          title: `💬 ${message.authorName}`,
          body: text,
          url: "/chat",
          tag: "wg-chat",
        })
      )
  );
  return members.length;
}

/** Sends a push straight to one member's devices, bypassing the inbox. */
export async function sendTestPush(memberId: number): Promise<number> {
  if (!pushConfigured()) return 0;
  const subs = await prisma.pushSubscription.findMany({
    where: { memberId },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  await pushToDevices(subs, {
    title: "It works! 🎉",
    body: "Notifications are on for this device.",
    url: "/settings",
    tag: "wg-test",
  });
  return subs.length;
}
