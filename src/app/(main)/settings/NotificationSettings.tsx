"use client";

import { useEffect, useState, useTransition } from "react";
import { Bell, BellOff, Share } from "lucide-react";
import {
  savePushSubscription,
  removePushSubscription,
  setPushPreference,
  sendTestNotification,
} from "@/actions/notifications";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

type Status =
  | "checking"
  | "unsupported"
  | "ios-install" // iPhone/iPad in a Safari tab: push needs the Home Screen app
  | "dev" // no service worker outside production builds
  | "denied"
  | "off"
  | "on";

function urlBase64ToUint8Array(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function isIOS() {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

export function NotificationSettings({
  vapidPublicKey,
  pushCleaning,
  pushMoney,
  pushChat,
}: {
  vapidPublicKey: string | null;
  pushCleaning: boolean;
  pushMoney: boolean;
  pushChat: boolean;
}) {
  const [status, setStatus] = useState<Status>("checking");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let next: Status;
      if (process.env.NODE_ENV !== "production") next = "dev";
      else if (isIOS() && !isStandalone()) next = "ios-install";
      else if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
        next = "unsupported";
      else if (Notification.permission === "denied") next = "denied";
      else {
        const sub = await currentSubscription();
        if (sub) {
          // Re-save on every visit: keeps the server in step if this phone's
          // subscription was moved to another flatmate or pruned as expired.
          await savePushSubscription(sub.toJSON(), navigator.userAgent);
        }
        next = sub ? "on" : "off";
      }
      if (!cancelled) setStatus(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function enable() {
    setMessage(null);
    startTransition(async () => {
      if (!vapidPublicKey) {
        setMessage("Push isn't set up on the server yet (missing VAPID keys).");
        return;
      }
      // Must run inside the tap: iOS only shows the prompt for a user gesture.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus(permission === "denied" ? "denied" : "off");
        return;
      }
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub =
          (await reg.pushManager.getSubscription()) ??
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
          }));
        const { ok } = await savePushSubscription(sub.toJSON(), navigator.userAgent);
        setStatus(ok ? "on" : "off");
        if (!ok) setMessage("Couldn't save this device. Try again?");
      } catch {
        setMessage("Your browser refused the subscription. Try again in a moment.");
      }
    });
  }

  function disable() {
    setMessage(null);
    startTransition(async () => {
      const sub = await currentSubscription();
      if (sub) {
        await removePushSubscription(sub.endpoint);
        await sub.unsubscribe().catch(() => {});
      }
      setStatus("off");
    });
  }

  function test() {
    setMessage(null);
    startTransition(async () => {
      const { devices } = await sendTestNotification();
      setMessage(
        devices > 0
          ? `Sent to ${devices} device${devices === 1 ? "" : "s"} 📬`
          : "No device is set up for push yet."
      );
    });
  }

  return (
    <Card className="flex flex-col items-start gap-3 p-4">
      <div>
        <h2 className="font-display text-lg font-bold">Notifications 🔔</h2>
        <p className="text-sm font-semibold text-ink/60">
          Cleaning reminders and money updates, straight to your phone. Everything
          also shows up under the bell at the top.
        </p>
      </div>

      {status === "checking" && <p className="text-sm font-semibold text-ink/50">Checking this device…</p>}

      {status === "dev" && (
        <p className="text-sm font-semibold text-ink/70">
          Push only works in the deployed (production) app.
        </p>
      )}

      {status === "unsupported" && (
        <p className="text-sm font-semibold text-ink/70">
          This browser can&apos;t do push notifications. Try Chrome, Edge, Firefox or
          the installed app.
        </p>
      )}

      {status === "ios-install" && (
        <div className="text-sm font-semibold text-ink/70">
          <p className="font-bold">On iPhone, add the app to your Home Screen first:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            <li>
              Tap Share <Share size={13} strokeWidth={2.5} className="inline align-[-1px]" /> in Safari
            </li>
            <li>Pick &ldquo;Add to Home Screen&rdquo;</li>
            <li>Open WG App from your Home Screen and come back here</li>
          </ol>
        </div>
      )}

      {status === "denied" && (
        <p className="text-sm font-semibold text-ink/70">
          Notifications are blocked for WG App. Allow them in your phone&apos;s
          settings (or the browser&apos;s site settings), then reopen this page.
        </p>
      )}

      {status === "off" && (
        <Button onClick={enable} disabled={busy} variant="coral" className="flex items-center gap-2">
          <Bell size={18} strokeWidth={2.5} />
          {busy ? "Turning on…" : "Turn on notifications"}
        </Button>
      )}

      {status === "on" && (
        <div className="flex w-full flex-col gap-3">
          <p className="font-semibold text-mint-dark">On for this device ✅</p>
          <PrefToggle
            label="🧽 Cleaning"
            hint="New week, reminders, missed jobs"
            category="cleaning"
            initial={pushCleaning}
          />
          <PrefToggle
            label="💶 Money"
            hint="New expenses, payments, bills, weekly 'you owe'"
            category="money"
            initial={pushMoney}
          />
          <PrefToggle
            label="💬 Chat"
            hint="New messages in the flat chat"
            category="chat"
            initial={pushChat}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={test} disabled={busy} variant="white" className="px-4 py-2 text-sm">
              Send me a test
            </Button>
            <Button
              onClick={disable}
              disabled={busy}
              variant="white"
              className="flex items-center gap-1.5 px-4 py-2 text-sm"
            >
              <BellOff size={15} strokeWidth={2.5} />
              Turn off on this device
            </Button>
          </div>
        </div>
      )}

      {message && <p className="text-sm font-bold text-ink/70">{message}</p>}
    </Card>
  );
}

function PrefToggle({
  label,
  hint,
  category,
  initial,
}: {
  label: string;
  hint: string;
  category: "cleaning" | "money" | "chat";
  initial: boolean;
}) {
  const [on, setOn] = useState(initial);
  const [, startTransition] = useTransition();

  return (
    <label className="flex cursor-pointer items-center gap-3">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          const next = e.target.checked;
          setOn(next);
          startTransition(() => setPushPreference(category, next));
        }}
        className="size-5 accent-coral"
      />
      <span className="flex-1">
        <span className="block font-bold">{label}</span>
        <span className="block text-xs font-semibold text-ink/60">{hint}</span>
      </span>
    </label>
  );
}
