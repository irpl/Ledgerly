"use client";

import { useState } from "react";
import { FormError, options, type Option } from "@/components/fields";
import { useSend } from "@/components/use-form";

type UnroutedEmail = {
  id: string;
  fromAddress: string;
  toAddress: string | null;
  subject: string;
  /** Text from the server. */
  receivedAt: string;
};

function UnroutedRow({ email, users }: { email: UnroutedEmail; users: Option[] }) {
  const [userId, setUserId] = useState(users[0]?.[0] ?? "");
  const { busy, error, run } = useSend();
  const assign = () =>
    run(`/api/admin/raw-emails/${email.id}/assign`, "POST", { userId }, "Could not assign email.");

  return (
    <li className="flex items-center justify-between gap-3 p-3 flex-wrap">
      <div className="min-w-0">
        <div className="text-sm font-medium truncate">{email.subject || "(no subject)"}</div>
        <div className="text-xs text-muted truncate">
          {email.fromAddress}
          {email.toAddress ? ` → ${email.toAddress}` : ""} · {email.receivedAt}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <select
          className="input py-1.5! text-xs w-auto"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          aria-label="Assign to user"
        >
          {options(users)}
        </select>
        <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={assign}>
          {busy ? "Assigning…" : "Assign"}
        </button>
      </div>
      <FormError error={error} className="w-full text-sm" />
    </li>
  );
}

/** Admin-only: emails no user matched, with an assign-to-user action. */
export function UnroutedEmails({ emails, users }: { emails: UnroutedEmail[]; users: Option[] }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Unrouted emails ({emails.length})</h2>
      <p className="text-sm text-muted max-w-2xl">
        These arrived without a matching recipient key or registered sender, so they
        belong to no one yet. Assign each to a user to run their parser rules.
      </p>
      <ul className="list-card max-w-3xl">
        {emails.map((email) => (
          <UnroutedRow key={email.id} email={email} users={users} />
        ))}
      </ul>
    </section>
  );
}
