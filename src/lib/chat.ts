import "server-only";
import { prisma } from "./prisma";

/** Longest message accepted, in characters. */
export const MAX_CHAT_LENGTH = 1000;
/** Messages per page (initial load and each "load earlier"). */
export const CHAT_PAGE_SIZE = 50;
/** Someone whose chat was on screen this recently gets no push for new messages. */
export const CHAT_ACTIVE_MS = 20_000;

/** What the client receives for one message. Deleted messages have body "". */
export type ChatMessageView = {
  id: number;
  authorId: number;
  body: string;
  createdAt: string;
  deleted: boolean;
};

const MESSAGE_SELECT = {
  id: true,
  authorId: true,
  body: true,
  createdAt: true,
  deletedAt: true,
} as const;

type Row = {
  id: number;
  authorId: number;
  body: string;
  createdAt: Date;
  deletedAt: Date | null;
};

function toView(m: Row): ChatMessageView {
  return {
    id: m.id,
    authorId: m.authorId,
    body: m.deletedAt ? "" : m.body,
    createdAt: m.createdAt.toISOString(),
    deleted: m.deletedAt !== null,
  };
}

/** Normalises a message: trims, drops trailing spaces per line, caps blank lines. */
export function cleanChatBody(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The newest page, or the page before `beforeId`, oldest first. */
export async function loadChatPage(beforeId?: number): Promise<{
  messages: ChatMessageView[];
  hasMore: boolean;
}> {
  const rows = await prisma.chatMessage.findMany({
    where: beforeId ? { id: { lt: beforeId } } : undefined,
    orderBy: { id: "desc" },
    take: CHAT_PAGE_SIZE + 1,
    select: MESSAGE_SELECT,
  });
  const hasMore = rows.length > CHAT_PAGE_SIZE;
  return { messages: rows.slice(0, CHAT_PAGE_SIZE).reverse().map(toView), hasMore };
}

/**
 * Everything a polling client is missing: messages newer than `afterId`, plus
 * messages deleted since `since` (so they disappear for everyone). `cursor` is
 * the server time to send back as the next `since`.
 */
export async function loadChatChanges(afterId: number, since: Date | null) {
  const cursor = new Date();
  const [fresh, deleted] = await Promise.all([
    prisma.chatMessage.findMany({
      where: { id: { gt: afterId } },
      orderBy: { id: "asc" },
      take: 200,
      select: MESSAGE_SELECT,
    }),
    since
      ? prisma.chatMessage.findMany({
          where: { deletedAt: { gte: since }, id: { lte: afterId } },
          select: { id: true },
        })
      : Promise.resolve([] as { id: number }[]),
  ]);
  return {
    messages: fresh.map(toView),
    deletedIds: deleted.map((d) => d.id),
    cursor: cursor.toISOString(),
  };
}

/**
 * Marks everything up to `lastId` as read for this member and records that the
 * chat is open on screen. Never moves the read marker backwards.
 */
export async function markChatSeen(memberId: number, lastId: number) {
  await prisma.$executeRaw`
    UPDATE "Member"
    SET "chatLastReadId" = GREATEST(
          "chatLastReadId",
          -- Clamp: a client-sent id past the newest message must not hide
          -- future messages from the unread count.
          LEAST(${lastId}, (SELECT COALESCE(MAX("id"), 0) FROM "ChatMessage"))
        ),
        "chatSeenAt" = NOW()
    WHERE "id" = ${memberId}`;
}

/** Messages from flatmates this member has not seen yet. */
export async function chatUnreadCount(memberId: number, lastReadId: number) {
  return prisma.chatMessage.count({
    where: { id: { gt: lastReadId }, authorId: { not: memberId }, deletedAt: null },
  });
}
