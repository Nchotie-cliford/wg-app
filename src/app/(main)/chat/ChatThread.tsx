"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { SendHorizontal, Trash2 } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { sendChatMessage, deleteChatMessage } from "@/actions/chat";
import type { ChatMessageView } from "@/lib/chat";

type ChatMember = { id: number; name: string; emoji: string; colorHex: string };
/** A message as shown: real ones have a positive id, ones still sending a negative one. */
type Shown = ChatMessageView & { pending?: boolean };

/** Poll every few seconds while people are talking, slower once it goes quiet. */
const FAST_POLL_MS = 3_000;
const SLOW_POLL_MS = 12_000;
const QUIET_AFTER_MS = 2 * 60_000;

const timeFmt = new Intl.DateTimeFormat("de-DE", {
  timeZone: "Europe/Berlin",
  hour: "2-digit",
  minute: "2-digit",
});
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" });
const dayLabelFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  weekday: "short",
  day: "numeric",
  month: "short",
});

function dayLabel(iso: string): string {
  const key = dayKeyFmt.format(new Date(iso));
  const today = dayKeyFmt.format(new Date());
  const yesterday = dayKeyFmt.format(new Date(Date.now() - 86_400_000));
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return dayLabelFmt.format(new Date(iso));
}

/** Turns http(s) links into tappable links; everything else stays plain text. */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="break-all underline"
          >
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </>
  );
}

function mergeMessages(current: Shown[], incoming: ChatMessageView[], deletedIds: number[]) {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  for (const id of deletedIds) {
    const m = byId.get(id);
    if (m) byId.set(id, { ...m, body: "", deleted: true });
  }
  const real = [...byId.values()].filter((m) => m.id > 0).sort((a, b) => a.id - b.id);
  const pending = current.filter((m) => m.id < 0);
  return [...real, ...pending];
}

export function ChatThread({
  meId,
  members,
  initialMessages,
  initialHasMore,
  initialUnread,
  initialCursor,
  maxLength,
}: {
  meId: number;
  members: ChatMember[];
  initialMessages: ChatMessageView[];
  initialHasMore: boolean;
  initialUnread: number;
  /** Server time of the initial render: deletions after it are polled. */
  initialCursor: string;
  maxLength: number;
}) {
  const router = useRouter();
  const memberById = new Map(members.map((m) => [m.id, m]));

  const [messages, setMessages] = useState<Shown[]>(initialMessages);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const messagesRef = useRef(messages);
  useLayoutEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const cursorRef = useRef<string>(initialCursor);
  const lastActivityRef = useRef(0);
  /** Restarts the poll loop right away (after sending, or coming back to the app). */
  const kickRef = useRef<() => void>(() => {});
  const pollingRef = useRef(false);
  const headerRefreshedRef = useRef(initialUnread === 0);
  const tempIdRef = useRef(-1);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottomRef = useRef(true);
  const prependAnchorRef = useRef<{ height: number; top: number } | null>(null);

  const lastRealId = () => {
    const real = messagesRef.current.filter((m) => m.id > 0);
    return real.length ? real[real.length - 1].id : 0;
  };

  /* ------------------------------- polling ------------------------------- */

  const poll = useCallback(async () => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    try {
      const visible = document.visibilityState === "visible";
      const params = new URLSearchParams({ after: String(lastRealId()), seen: visible ? "1" : "0" });
      params.set("since", cursorRef.current);
      const res = await fetch(`/api/chat?${params}`, { cache: "no-store" });
      // Signed out (redirected to the login page): reload into it.
      if (res.redirected || !res.headers.get("content-type")?.includes("application/json")) {
        window.location.reload();
        return;
      }
      if (!res.ok) return;
      const data: { messages: ChatMessageView[]; deletedIds: number[]; cursor: string } =
        await res.json();
      cursorRef.current = data.cursor;
      if (data.messages.length > 0 || data.deletedIds.length > 0) {
        if (data.messages.some((m) => m.authorId !== meId)) lastActivityRef.current = Date.now();
        setMessages((cur) => mergeMessages(cur, data.messages, data.deletedIds));
      }
      // The header badge was rendered before this visit marked things read.
      if (visible && !headerRefreshedRef.current) {
        headerRefreshedRef.current = true;
        router.refresh();
      }
    } catch {
      // Offline or a hiccup: the next poll tries again.
    } finally {
      pollingRef.current = false;
    }
  }, [meId, router]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    const plan = (delay: number) => {
      if (timer) clearTimeout(timer);
      timer = null;
      // Hidden tab or app in the background: stop until it comes back.
      if (stopped || document.visibilityState !== "visible") return;
      timer = setTimeout(tick, delay);
    };
    const tick = async () => {
      await poll();
      const quiet = Date.now() - lastActivityRef.current > QUIET_AFTER_MS;
      plan(quiet ? SLOW_POLL_MS : FAST_POLL_MS);
    };
    const kick = () => {
      lastActivityRef.current = Date.now();
      plan(0);
    };
    kickRef.current = kick;

    const onVisibility = () => {
      if (document.visibilityState === "visible") kick();
      else if (timer) clearTimeout(timer);
    };
    document.addEventListener("visibilitychange", onVisibility);
    kick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [poll]);

  /* ------------------------------ scrolling ------------------------------ */

  useEffect(() => {
    const onScroll = () => {
      const fromBottom =
        document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
      stickToBottomRef.current = fromBottom < 160;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    if (anchor) {
      // Older messages were added on top: keep what the reader was looking at.
      prependAnchorRef.current = null;
      window.scrollTo({ top: anchor.top + document.documentElement.scrollHeight - anchor.height });
      return;
    }
    // To the very end of the page, so the newest message sits above the
    // message box and the bottom bar rather than behind them.
    if (stickToBottomRef.current) {
      window.scrollTo({ top: document.documentElement.scrollHeight });
    }
  }, [messages]);

  /* ------------------------------- actions ------------------------------- */

  async function send() {
    const body = draft.trim();
    if (!body) return;
    if (body.length > maxLength) {
      setError(`That's a long one 😅 Keep it under ${maxLength} characters.`);
      return;
    }
    const tempId = tempIdRef.current--;
    const temp: Shown = {
      id: tempId,
      authorId: meId,
      body,
      createdAt: new Date().toISOString(),
      deleted: false,
      pending: true,
    };
    setError(null);
    setDraft("");
    stickToBottomRef.current = true;
    lastActivityRef.current = Date.now();
    setMessages((cur) => [...cur, temp]);
    inputRef.current?.focus();

    const result = await sendChatMessage(body).catch(() => ({
      ok: false as const,
      error: "Couldn't send. Check your connection and try again.",
    }));
    setMessages((cur) => {
      const rest = cur.filter((m) => m.id !== tempId);
      return result.ok ? mergeMessages(rest, [result.message], []) : rest;
    });
    if (!result.ok) {
      setError(result.error);
      setDraft((d) => (d ? d : body));
    }
    kickRef.current();
  }

  async function remove(id: number) {
    if (!window.confirm("Delete this message for everyone?")) return;
    setSelected(null);
    const { ok } = await deleteChatMessage(id).catch(() => ({ ok: false }));
    if (ok) setMessages((cur) => mergeMessages(cur, [], [id]));
    else setError("Couldn't delete that message.");
  }

  async function loadOlder() {
    const first = messages.find((m) => m.id > 0);
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await fetch(`/api/chat?before=${first.id}`, { cache: "no-store" });
      if (!res.ok || res.redirected) return;
      const data: { messages: ChatMessageView[]; hasMore: boolean } = await res.json();
      prependAnchorRef.current = {
        height: document.documentElement.scrollHeight,
        top: window.scrollY,
      };
      setHasMore(data.hasMore);
      setMessages((cur) => mergeMessages(cur, data.messages, []));
    } finally {
      setLoadingOlder(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends on a keyboard; on phones it stays a new line (send button).
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing &&
      window.matchMedia("(pointer: fine)").matches
    ) {
      e.preventDefault();
      void send();
    }
  }

  // Grow the textarea with its content, up to a few lines.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  /* -------------------------------- render ------------------------------- */

  return (
    <div className="flex flex-col gap-3">
      {hasMore && (
        <button
          type="button"
          onClick={loadOlder}
          disabled={loadingOlder}
          className="self-center rounded-full border-2 border-ink bg-white px-4 py-1.5 font-display text-sm font-bold shadow-sticker-sm active:scale-95 disabled:opacity-60"
        >
          {loadingOlder ? "Loading…" : "Load earlier messages"}
        </button>
      )}

      {messages.length === 0 && (
        <div className="rounded-blob border-2 border-dashed border-ink/30 p-8 text-center font-semibold text-ink/60">
          <div className="mb-2 text-4xl">👋</div>
          No messages yet. Say hi to the flat!
        </div>
      )}

      <ol className="flex flex-col gap-1" aria-label="Messages" aria-live="polite">
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const author = memberById.get(m.authorId);
          const mine = m.authorId === meId;
          const newDay = !prev || dayKeyFmt.format(new Date(prev.createdAt)) !== dayKeyFmt.format(new Date(m.createdAt));
          // Group consecutive messages from one person within 5 minutes.
          const grouped =
            !newDay &&
            prev.authorId === m.authorId &&
            new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
          const canDelete = mine && m.id > 0 && !m.deleted;

          return (
            <li key={m.id} className="flex flex-col">
              {newDay && (
                <span
                  suppressHydrationWarning
                  className="my-2 self-center rounded-full bg-ink/10 px-3 py-0.5 text-xs font-bold text-ink/60"
                >
                  {dayLabel(m.createdAt)}
                </span>
              )}
              <div className={`flex items-end gap-2 ${mine ? "flex-row-reverse" : ""} ${grouped ? "" : "mt-2"}`}>
                <span className={`w-8 shrink-0 ${mine ? "hidden" : ""}`}>
                  {!grouped && author && <Avatar member={author} size="sm" />}
                </span>
                <div className={`flex max-w-[78%] flex-col ${mine ? "items-end" : "items-start"}`}>
                  {!grouped && !mine && author && (
                    <span className="mb-0.5 ml-1 font-display text-xs font-bold text-ink/60">
                      {author.name}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!canDelete}
                    onClick={() => setSelected((s) => (s === m.id ? null : m.id))}
                    className={`whitespace-pre-wrap break-words rounded-2xl border-2 border-ink px-3 py-2 text-left text-[15px] font-semibold leading-snug ${
                      m.deleted
                        ? "bg-white/60 italic text-ink/50"
                        : mine
                          ? "bg-sunny shadow-sticker-sm"
                          : "bg-white shadow-sticker-sm"
                    } ${m.pending ? "opacity-60" : ""} ${canDelete ? "cursor-pointer" : "cursor-default"}`}
                  >
                    {m.deleted ? "Message deleted" : <Linkified text={m.body} />}
                    <span
                      suppressHydrationWarning
                      className="ml-2 inline-block translate-y-0.5 text-[10px] font-bold text-ink/45"
                    >
                      {m.pending ? "sending…" : timeFmt.format(new Date(m.createdAt))}
                    </span>
                  </button>
                  {selected === m.id && canDelete && (
                    <button
                      type="button"
                      onClick={() => remove(m.id)}
                      className="mt-1 flex items-center gap-1 rounded-full border-2 border-ink bg-coral px-3 py-1 font-display text-xs font-bold text-white shadow-sticker-sm active:scale-95"
                    >
                      <Trash2 size={13} strokeWidth={2.5} /> Delete
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        // A cream strip behind the box hides messages scrolling underneath it,
        // down to the top of the bottom bar.
        className="sticky bottom-[4.25rem] z-40 -mx-4 mt-1 flex flex-col gap-1 bg-cream px-4 pb-3 pt-2"
      >
        {error && (
          <p role="status" className="rounded-full bg-coral px-3 py-1 text-center text-sm font-bold text-white">
            {error}
          </p>
        )}
        <div className="flex items-end gap-2 rounded-3xl border-2 border-ink bg-white p-1.5 shadow-sticker">
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <textarea
            id="chat-input"
            ref={inputRef}
            rows={1}
            value={draft}
            maxLength={maxLength + 200}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Message the flat…"
            className="max-h-36 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] font-semibold outline-none placeholder:text-ink/40"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send"
            className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-mint shadow-sticker-sm transition-all active:scale-90 disabled:opacity-40"
          >
            <SendHorizontal size={18} strokeWidth={2.5} />
          </button>
        </div>
      </form>
    </div>
  );
}
