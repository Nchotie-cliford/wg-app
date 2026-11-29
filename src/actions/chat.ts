"use server";

import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/session";
import { pushChatMessage } from "@/lib/notify";
import {
  CHAT_ACTIVE_MS,
  MAX_CHAT_LENGTH,
  cleanChatBody,
  markChatSeen,
  type ChatMessageView,
} from "@/lib/chat";

/** How many messages one person may send per minute (typo bursts are fine). */
const MAX_PER_MINUTE = 20;

export async function sendChatMessage(
  raw: string
): Promise<{ ok: true; message: ChatMessageView } | { ok: false; error: string }> {
  const me = await requireMember();
  const body = cleanChatBody(typeof raw === "string" ? raw : "");
  if (!body) return { ok: false, error: "Type something first 🙂" };
  if (body.length > MAX_CHAT_LENGTH) {
    return { ok: false, error: `That's a long one 😅 Keep it under ${MAX_CHAT_LENGTH} characters.` };
  }

  const recent = await prisma.chatMessage.count({
    where: { authorId: me.id, createdAt: { gt: new Date(Date.now() - 60_000) } },
  });
  if (recent >= MAX_PER_MINUTE) return { ok: false, error: "Slow down a little 🐢" };

  const message = await prisma.chatMessage.create({
    data: { authorId: me.id, body },
    select: { id: true, authorId: true, body: true, createdAt: true },
  });
  // Your own message is read by definition.
  await markChatSeen(me.id, message.id);

  after(async () => {
    try {
      await pushChatMessage({ ...message, authorName: me.name }, CHAT_ACTIVE_MS);
    } catch (err) {
      console.error("[chat] push failed", err);
    }
  });

  return {
    ok: true,
    message: {
      id: message.id,
      authorId: message.authorId,
      body: message.body,
      createdAt: message.createdAt.toISOString(),
      deleted: false,
    },
  };
}

/** Authors can delete their own messages; everyone sees "message deleted". */
export async function deleteChatMessage(id: number): Promise<{ ok: boolean }> {
  const me = await requireMember();
  if (!Number.isInteger(id)) return { ok: false };
  const { count } = await prisma.chatMessage.updateMany({
    where: { id, authorId: me.id, deletedAt: null },
    data: { deletedAt: new Date(), body: "" },
  });
  return { ok: count > 0 };
}
