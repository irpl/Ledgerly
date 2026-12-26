"use client";

import { useState } from "react";
import { KeyRound, Trash2, TriangleAlert } from "lucide-react";
import { API_TOKEN_LIFETIMES, API_TOKEN_SCOPE_LABELS } from "@/lib/api-token-shared";
import { send } from "@/lib/send";
import { Field, SaveForm, SelectField, labelOptions } from "@/components/fields";
import { Copyable } from "@/components/settings/copyable";
import { Button } from "@/components/ui";
import { useForm, useSend } from "@/components/use-form";

/** `history` is when it was made, last used and expires, as text from the server. */
type Token = { id: string; name: string; prefix: string; scope: "read" | "full"; history: string };

export function McpAccess({ tokens, mcpUrl }: { tokens: Token[]; mcpUrl: string }) {
  const form = useForm("token", { name: "", scope: "full", lifetime: "0" });
  const { values, bind } = form;
  const revoking = useSend({ alert: true });
  // Set once, right after minting: the only moment the secret is readable.
  const [freshToken, setFreshToken] = useState<string | null>(null);

  async function create() {
    const created = await form.run<{ token: string }>(
      "/api/me/tokens",
      "POST",
      {
        name: values.name.trim(),
        scope: values.scope,
        expiresInDays: API_TOKEN_LIFETIMES[Number(values.lifetime)].days,
      },
      "Could not create the token."
    );
    if (!created) return;
    setFreshToken(created.token);
    form.set({ name: "" });
  }

  function revoke({ id, name }: Token) {
    if (!confirm(`Revoke "${name}"? Anything using it stops working immediately.`)) return;
    void revoking.attempt(async () => {
      const result = await send(`/api/me/tokens/${id}`, "DELETE");
      if (result.error === null) return result;
      return { data: null, error: `"${name}" wasn't revoked: ${result.error}` };
    });
  }

  return (
    <div className="card max-w-2xl space-y-5">
      <p className="text-xs text-muted">
        Connect Claude to this ledger with an MCP server, so it can read your accounts and record
        transactions for you. Create a token below, then point your MCP client at{" "}
        <code className="amount text-secondary break-all">{mcpUrl}</code> with the token as a
        bearer credential. A token acts as you — treat it like a password.
      </p>

      {freshToken && (
        <div className="rounded-lg border border-accent/50 bg-accent/10 p-3 space-y-3">
          <div className="flex items-start gap-2 text-sm">
            <TriangleAlert size={16} className="text-accent shrink-0 mt-0.5" aria-hidden />
            <span>
              Copy this token now — it is shown once and cannot be recovered. Revoke it here if it
              ever leaks.
            </span>
          </div>
          <Copyable value={freshToken} label="API token" className="text-sm text-secondary" />
          <div>
            <div className="label text-xs">Add it to Claude Code</div>
            <Copyable
              value={
                `claude mcp add --transport http ledgerly ${mcpUrl} ` +
                `--header "Authorization: Bearer ${freshToken}"`
              }
              label="setup command"
              className="text-xs text-muted"
            />
          </div>
          <button type="button" onClick={() => setFreshToken(null)} className="btn-ghost btn-sm">
            Done
          </button>
        </div>
      )}

      {tokens.length > 0 && (
        <ul className="divide-y divide-border-subtle">
          {tokens.map((token) => (
            <li key={token.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <KeyRound size={14} className="text-muted shrink-0" aria-hidden />
                  <span className="truncate">{token.name}</span>
                  <span className="text-xs text-muted shrink-0">
                    {API_TOKEN_SCOPE_LABELS[token.scope]}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-muted">
                  <code className="amount">{token.prefix}…</code> · {token.history}
                </div>
              </div>
              <Button
                icon={Trash2}
                size={14}
                onClick={() => revoke(token)}
                disabled={revoking.busy}
                className="btn-danger px-2.5! py-1.5! text-xs shrink-0"
                aria-label={`Revoke ${token.name}`}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}

      <SaveForm
        form={form}
        save={create}
        label="Create token"
        busyLabel="Creating…"
        className="space-y-3"
      >
        <div className="flex flex-col sm:flex-row gap-2">
          <Field
            label="Token name"
            labelClass="text-xs"
            box="flex-1"
            placeholder="Claude on my laptop"
            maxLength={100}
            required
            {...bind("name")}
          />
          <SelectField
            label="Access"
            labelClass="text-xs"
            box="sm:w-40"
            className="cursor-pointer"
            list={labelOptions(["full", "read"], API_TOKEN_SCOPE_LABELS)}
            {...bind("scope")}
          />
          <SelectField
            label="Expires"
            labelClass="text-xs"
            box="sm:w-36"
            className="cursor-pointer"
            list={API_TOKEN_LIFETIMES.map(({ label }, i) => [String(i), label])}
            {...bind("lifetime")}
          />
        </div>
        <p className="text-xs text-muted">
          Read-only tokens can look at everything but change nothing — the safest choice for
          questions and reports. Neither kind can change your password or create more tokens.
        </p>
      </SaveForm>
    </div>
  );
}
