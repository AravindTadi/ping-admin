"use client";

import { useEffect } from "react";
import { isReauthenticating } from "@/lib/client/fetch";

const EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Keeps a dashboard that is left open for weeks (a kitchen tablet) signed in: Auth.js renews
 * the session cookie whenever its session endpoint is read. Nothing else renews it.
 */
export function SessionKeepAlive() {
  useEffect(() => {
    const renew = () => {
      if (isReauthenticating()) return; // a password change is replacing the cookie right now
      void fetch("/api/auth/session", { cache: "no-store" }).catch(() => undefined);
    };
    renew();
    const timer = window.setInterval(renew, EVERY_MS);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}
