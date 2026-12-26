"use client";

import { useSend } from "@/components/use-form";

export function ArchiveButton({ accountId, archived }: { accountId: string; archived: boolean }) {
  const { busy, run } = useSend({ to: "/accounts", alert: true });
  const toggle = () => run(`/api/accounts/${accountId}`, "PATCH", { archived: !archived });

  return (
    <button onClick={toggle} disabled={busy} className="btn-ghost">
      {busy ? "Working…" : archived ? "Unarchive" : "Archive"}
    </button>
  );
}
