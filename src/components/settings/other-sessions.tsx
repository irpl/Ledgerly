"use client";

import { LogOut } from "lucide-react";
import { FormError } from "@/components/fields";
import { Button } from "@/components/ui";
import { useSend } from "@/components/use-form";

export function OtherSessions() {
  const { busy, done, error, run } = useSend({ refresh: false });
  const logOut = () =>
    run("/api/me/sessions", "DELETE", undefined, "Could not log out other devices.");

  return (
    <div className="card max-w-lg space-y-3">
      <p className="text-sm text-muted">
        Signs out every other browser and phone where you are logged in. This device stays
        signed in. Claude / MCP tokens are not affected; revoke those above.
      </p>
      <FormError error={error} />
      {done && <p role="status" className="text-sm text-secondary">Other devices have been logged out.</p>}
      <Button icon={LogOut} className="btn-ghost" onClick={logOut} disabled={busy}>
        {busy ? "Logging out…" : "Log out other devices"}
      </Button>
    </div>
  );
}
