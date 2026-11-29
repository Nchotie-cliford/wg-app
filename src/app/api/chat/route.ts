import { NextResponse, type NextRequest } from "next/server";
import { requireMember } from "@/lib/session";
import { loadChatChanges, loadChatPage, markChatSeen } from "@/lib/chat";

/**
 * Polled by the open chat.
 *
 *   GET /api/chat?after=<id>&since=<iso>[&seen=1]
 *     New messages after <id> and deletions since <since>. With seen=1 (the
 *     chat is visible) the read marker moves forward and pushes are paused.
 *   GET /api/chat?before=<id>
 *     The page of older messages before <id>.
 *
 * Authorizes itself (the proxy skips /api): an expired session redirects to
 * /whoami, which the client treats as "reload the page".
 */
export async function GET(request: NextRequest) {
  const me = await requireMember();
  const params = request.nextUrl.searchParams;

  const before = Number(params.get("before"));
  if (params.has("before")) {
    if (!Number.isInteger(before) || before < 1) {
      return NextResponse.json({ error: "bad before" }, { status: 400 });
    }
    return json(await loadChatPage(before));
  }

  const after = Number(params.get("after") ?? 0);
  if (!Number.isInteger(after) || after < 0) {
    return NextResponse.json({ error: "bad after" }, { status: 400 });
  }
  const sinceRaw = params.get("since");
  const since = sinceRaw ? new Date(sinceRaw) : null;
  if (since && Number.isNaN(since.getTime())) {
    return NextResponse.json({ error: "bad since" }, { status: 400 });
  }

  const changes = await loadChatChanges(after, since);
  if (params.get("seen") === "1") {
    const lastId = changes.messages.at(-1)?.id ?? after;
    await markChatSeen(me.id, lastId);
  }
  return json(changes);
}

function json(data: unknown) {
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
