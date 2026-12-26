"use client";

import { Trash2 } from "lucide-react";
import { FormError, SaveForm } from "@/components/fields";
import { Copyable } from "@/components/settings/copyable";
import { Button } from "@/components/ui";
import { useForm, useSend } from "@/components/use-form";

export function InboundEmailCard({
  inboundKey,
  inboundDomain,
  forwardAddresses,
}: {
  inboundKey: string;
  inboundDomain: string | null;
  forwardAddresses: { id: string; address: string }[];
}) {
  const url = "/api/me/forward-addresses";
  const form = useForm("forward", { address: "" });
  const removal = useSend();

  async function add() {
    const body = { address: form.values.address.trim() };
    if (await form.run(url, "POST", body, "Could not add address.")) form.reset();
  }

  return (
    <div className="card max-w-lg space-y-4">
      <div>
        <div className="label">Your inbound address</div>
        {inboundDomain ? (
          <>
            <Copyable
              value={`${inboundKey}@${inboundDomain}`}
              label={`${inboundKey}@${inboundDomain} to clipboard`}
              className="text-sm text-secondary"
            />
            <p className="mt-1 text-xs text-muted">
              Click to copy. Bank alerts forwarded to this address are routed to your
              account automatically. Plus-addressing works too (anything+{inboundKey}@
              {inboundDomain}).
            </p>
          </>
        ) : (
          <p className="text-xs text-muted">
            Inbound key: <code className="amount">{inboundKey}</code> (ask the
            administrator for the inbound email domain).
          </p>
        )}
      </div>

      <div>
        <label htmlFor="forward-address" className="label">
          Forward-from addresses
        </label>
        <p className="text-xs text-muted mb-2">
          Emails you forward manually arrive “from” your own mailbox. Register those
          addresses here so they route to you.
        </p>
        {forwardAddresses.length > 0 && (
          <ul className="divide-y divide-border-subtle mb-3">
            {forwardAddresses.map(({ id, address }) => (
              <li key={id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm break-all">{address}</span>
                <Button
                  icon={Trash2}
                  size={14}
                  onClick={() => removal.run(`${url}/${id}`, "DELETE")}
                  disabled={removal.busy}
                  className="btn-ghost px-2! py-1! text-xs shrink-0"
                  aria-label={`Remove ${address}`}
                />
              </li>
            ))}
          </ul>
        )}
        <SaveForm
          form={form}
          save={add}
          label="Add"
          busyLabel="Adding…"
          className="flex flex-wrap gap-2"
          errorClass="order-last w-full text-sm"
        >
          <input
            className="input flex-1"
            type="email"
            placeholder="you@gmail.com"
            required
            {...form.bind("address")}
          />
        </SaveForm>
        <FormError error={removal.error} className="mt-2 text-sm" />
      </div>
    </div>
  );
}
