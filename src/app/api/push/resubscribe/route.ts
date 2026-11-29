import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * Called by the service worker on `pushsubscriptionchange`, when the browser
 * rotates a device's push endpoint. The service worker has no reliable session
 * here, so the old endpoint itself is the proof: it is an unguessable URL only
 * this device and our database know. Unknown old endpoints are ignored, so this
 * can only move an existing subscription, never create one.
 */
export async function POST(request: Request) {
  let body: {
    oldEndpoint?: unknown;
    subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const oldEndpoint = typeof body.oldEndpoint === "string" ? body.oldEndpoint : "";
  const sub = body.subscription;
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth : "";
  if (!oldEndpoint || !/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const old = await prisma.pushSubscription.findUnique({ where: { endpoint: oldEndpoint } });
  if (!old) return NextResponse.json({ ok: false }, { status: 404 });

  await prisma.$transaction([
    prisma.pushSubscription.delete({ where: { id: old.id } }),
    prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { memberId: old.memberId, p256dh, auth },
      create: { memberId: old.memberId, endpoint, p256dh, auth, userAgent: old.userAgent },
    }),
  ]);
  return NextResponse.json({ ok: true });
}
