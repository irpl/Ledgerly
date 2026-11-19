"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";

export function OtherSessions() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleClick() {
    setBusy(true);
    setError(null);
    setDone(false);
    const res = await fetch("/api/me/sessions", { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "Could not log out other devices.");
      return;
    }
    setDone(true);
  }

  return (
    <div className="card max-w-lg space-y-3">
      <p className="text-sm text-muted">
        Signs out every other browser and phone where you are logged in. This device stays
        signed in. Claude / MCP tokens are not affected; revoke those above.
      </p>
      {error && <p className="text-sm text-danger">{error}</p>}
      {done && <p className="text-sm text-secondary">Other devices have been logged out.</p>}
      <button type="button" className="btn-ghost" onClick={handleClick} disabled={busy}>
        <LogOut size={16} aria-hidden />
        {busy ? "Logging out…" : "Log out other devices"}
      </button>
    </div>
  );
}
