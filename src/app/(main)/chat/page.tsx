import { prisma } from "@/lib/prisma";
import { requireMember, SAFE_MEMBER_SELECT } from "@/lib/session";
import { chatUnreadCount, loadChatPage, MAX_CHAT_LENGTH } from "@/lib/chat";
import { ChatThread } from "./ChatThread";

export const metadata = { title: "Chat · WG App" };

export default async function ChatPage() {
  const me = await requireMember();
  const renderedAt = new Date().toISOString();
  const [members, page, marker] = await Promise.all([
    prisma.member.findMany({ select: SAFE_MEMBER_SELECT, orderBy: { order: "asc" } }),
    loadChatPage(),
    prisma.member.findUnique({ where: { id: me.id }, select: { chatLastReadId: true } }),
  ]);
  const unread = await chatUnreadCount(me.id, marker?.chatLastReadId ?? 0);

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-3xl font-extrabold">Flat chat 💬</h1>
        <p className="font-semibold text-ink/60">Everyone in the flat sees this.</p>
      </div>
      <ChatThread
        meId={me.id}
        members={members.map((m) => ({ id: m.id, name: m.name, emoji: m.emoji, colorHex: m.colorHex }))}
        initialMessages={page.messages}
        initialHasMore={page.hasMore}
        initialUnread={unread}
        initialCursor={renderedAt}
        maxLength={MAX_CHAT_LENGTH}
      />
    </div>
  );
}
