"use client";

import { useEffect } from "react";
import { markAllNotificationsRead } from "@/actions/notifications";

/**
 * Opening the inbox marks everything read. Done from the client after render
 * (not during the server render), so prefetching the page never clears the
 * badge. The page still shows what was unread on this visit.
 */
export function MarkAllRead() {
  useEffect(() => {
    markAllNotificationsRead().catch(() => {});
  }, []);
  return null;
}
