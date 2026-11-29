"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export function ServiceWorkerRegister() {
  const pathname = usePathname();

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker
        // updateViaCache "none": always check the network for a new sw.js.
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch(() => {});
    };

    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
      return () => window.removeEventListener("load", register);
    }
  }, []);

  // /whoami is only reachable without a session (the proxy sends logged-in
  // members home), so landing here means a logout or an expired session: drop
  // the cached pages so they can't be opened offline by whoever picks up the
  // phone next.
  useEffect(() => {
    if (pathname !== "/whoami") return;
    navigator.serviceWorker?.controller?.postMessage("wg:clear-pages");
  }, [pathname]);

  return null;
}
