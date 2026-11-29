import Link from "next/link";
import { Bell, MessageCircle } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { chatUnreadCount } from "@/lib/chat";
import { AppBadge } from "@/components/pwa/AppBadge";

const iconButton =
  "relative flex size-10 items-center justify-center rounded-full border-2 border-ink bg-white shadow-sticker-sm transition-all hover:-translate-y-0.5 active:scale-95";

function CountBadge({ count, color }: { count: number; color: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={`absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-ink px-1 font-display text-[11px] font-bold leading-none ${color}`}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

/**
 * Header chat + bell buttons with their unread counts. The installed app's
 * icon badge shows both added together.
 */
export async function NotificationBell() {
  const me = await requireMember();
  const [unread, marker] = await Promise.all([
    prisma.notification.count({ where: { memberId: me.id, readAt: null } }),
    prisma.member.findUnique({ where: { id: me.id }, select: { chatLastReadId: true } }),
  ]);
  const chatUnread = await chatUnreadCount(me.id, marker?.chatLastReadId ?? 0);

  return (
    <>
      <Link
        href="/chat"
        aria-label={chatUnread > 0 ? `Flat chat, ${chatUnread} unread` : "Flat chat"}
        className={iconButton}
      >
        <MessageCircle size={18} strokeWidth={2.5} />
        <CountBadge count={chatUnread} color="bg-sky text-white" />
      </Link>
      <Link
        href="/notifications"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        className={iconButton}
      >
        <Bell size={18} strokeWidth={2.5} />
        <CountBadge count={unread} color="bg-coral text-white" />
      </Link>
      <AppBadge count={unread + chatUnread} />
    </>
  );
}
