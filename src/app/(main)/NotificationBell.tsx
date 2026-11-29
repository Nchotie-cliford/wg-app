import Link from "next/link";
import { Bell } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { AppBadge } from "@/components/pwa/AppBadge";

/** Header bell with the unread count; links to the inbox. */
export async function NotificationBell() {
  const me = await requireMember();
  const unread = await prisma.notification.count({
    where: { memberId: me.id, readAt: null },
  });

  return (
    <Link
      href="/notifications"
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
      className="relative flex size-10 items-center justify-center rounded-full border-2 border-ink bg-white shadow-sticker-sm transition-all hover:-translate-y-0.5 active:scale-95"
    >
      <Bell size={18} strokeWidth={2.5} />
      {unread > 0 && (
        <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-ink bg-coral px-1 font-display text-[11px] font-bold leading-none text-white">
          {unread > 9 ? "9+" : unread}
        </span>
      )}
      <AppBadge count={unread} />
    </Link>
  );
}
