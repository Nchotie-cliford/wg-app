import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { MarkAllRead } from "./MarkAllRead";

// The flat's clock, not the server's (Vercel runs in UTC).
const stamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export default async function NotificationsPage() {
  const me = await requireMember();
  const items = await prisma.notification.findMany({
    where: { memberId: me.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const hasUnread = items.some((n) => !n.readAt);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-extrabold">Notifications 🔔</h1>
        <p className="font-semibold text-ink/60">
          The last 90 days.{" "}
          <Link href="/settings" className="text-sky underline">
            Push settings
          </Link>
        </p>
      </div>

      {hasUnread && <MarkAllRead />}

      {items.length === 0 ? (
        <EmptyState emoji="📭" message="Nothing yet. Reminders and money updates land here." />
      ) : (
        <div className="flex flex-col gap-2">
          {items.map((n) => (
            <Link key={n.id} href={n.url}>
              <Card className="flex flex-col gap-0.5 p-3 transition-all hover:-translate-y-0.5">
                <span className="flex items-start gap-2">
                  {!n.readAt && (
                    <span
                      aria-label="unread"
                      className="mt-1.5 size-2.5 shrink-0 rounded-full border border-ink bg-coral"
                    />
                  )}
                  <span className="flex-1 font-display font-bold leading-tight">{n.title}</span>
                </span>
                <span className="text-sm font-semibold text-ink/70">{n.body}</span>
                <span className="text-xs font-semibold text-ink/40">
                  {stamp.format(n.createdAt)}
                </span>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
