import { NextResponse } from "next/server";
import { runMorningNotifications } from "@/lib/reminders";

export const dynamic = "force-dynamic";

/**
 * Daily morning notifications (see lib/reminders.ts). Invoked by Vercel Cron
 * (vercel.json), which sends `Authorization: Bearer $CRON_SECRET`. Safe to
 * call more than once a day: every notice has a dedupe key.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await runMorningNotifications();
  return NextResponse.json({ ok: true, ...result, ranAt: new Date().toISOString() });
}
