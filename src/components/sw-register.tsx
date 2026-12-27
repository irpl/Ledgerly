"use client";

import { useEffect } from "react";

/** A new version is a new script address, so each release starts with a fresh cache. */
export function ServiceWorkerRegister({ version }: { version: string }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(`/sw.js?v=${version}`).catch(() => {
      // Registration failure is non-fatal; the app works without it.
    });
  }, [version]);
  return null;
}
