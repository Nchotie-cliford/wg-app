"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { sendTestPush } from "@/lib/notify";

type SubscriptionJSON = {
  endpoint?: unknown;
  keys?: { p256dh?: unknown; auth?: unknown };
};

/** Stores (or re-assigns) this device's push subscription for the session member. */
export async function savePushSubscription(
  sub: SubscriptionJSON,
  userAgent: string
): Promise<{ ok: boolean }> {
  const me = await requireMember();
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth : "";
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) {
    return { ok: false };
  }

  // A shared phone that switches flatmates keeps one endpoint: upsert moves it
  // to whoever is logged in now, so pushes never reach the previous person.
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    update: { memberId: me.id, p256dh, auth, userAgent: userAgent.slice(0, 300) },
    create: { memberId: me.id, endpoint, p256dh, auth, userAgent: userAgent.slice(0, 300) },
  });
  return { ok: true };
}

export async function removePushSubscription(endpoint: string): Promise<void> {
  const me = await requireMember();
  if (typeof endpoint !== "string") return;
  await prisma.pushSubscription.deleteMany({ where: { endpoint, memberId: me.id } });
}

export async function setPushPreference(
  category: "cleaning" | "money" | "chat",
  enabled: boolean
): Promise<void> {
  const me = await requireMember();
  const data =
    category === "cleaning"
      ? { pushCleaning: !!enabled }
      : category === "money"
        ? { pushMoney: !!enabled }
        : category === "chat"
          ? { pushChat: !!enabled }
          : null;
  if (!data) return;
  await prisma.member.update({ where: { id: me.id }, data });
  revalidatePath("/settings");
}

export async function sendTestNotification(): Promise<{ devices: number }> {
  const me = await requireMember();
  return { devices: await sendTestPush(me.id) };
}

export async function markAllNotificationsRead(): Promise<void> {
  const me = await requireMember();
  await prisma.notification.updateMany({
    where: { memberId: me.id, readAt: null },
    data: { readAt: new Date() },
  });
  revalidatePath("/", "layout");
}
