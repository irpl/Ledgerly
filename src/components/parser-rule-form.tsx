"use client";

import { useId, useState } from "react";
import { offeredAccounts, type AccountDTO } from "@/lib/account-shared";
import { Field, SaveForm, SelectField, TextArea, accountOptions } from "@/components/fields";
import { useForm } from "@/components/use-form";

const EXAMPLE_PATTERN = String.raw`(?<direction>debited|credited).*?(?<amount>[\d,]+\.\d{2}).*?at (?<merchant>.+?) on (?<date>\d{2}-\w{3}-\d{4})`;

export const DIRECTIONS = [["outflow", "Money out"], ["inflow", "Money in"]] as const;

function TesterResult({ pattern, sample }: { pattern: string; sample: string }) {
  if (!pattern || !sample) return null;
  let match: RegExpExecArray | null;
  try {
    match = new RegExp(pattern, "i").exec(sample);
  } catch (e) {
    return <p className="text-xs text-negative">Invalid regex: {String(e)}</p>;
  }
  if (!match) return <p className="text-xs text-negative">Pattern does not match the sample.</p>;
  const groups = match.groups ?? {};
  return (
    <div className="text-xs space-y-0.5">
      <p className="text-positive">Pattern matches ✓</p>
      {["amount", "date", "merchant", "direction"].map((g) => (
        <p key={g} className="text-muted">
          {g}:{" "}
          <span className="amount text-foreground">
            {groups[g] !== undefined ? `"${groups[g]}"` : "—"}
          </span>
        </p>
      ))}
    </div>
  );
}

export type EditableRule = {
  id: string;
  name: string;
  senderMatch: string;
  subjectPattern: string | null;
  bodyPattern: string;
  accountId: string;
  defaultDirection: string;
  priority: number;
};

export function ParserRuleForm({
  accounts: allAccounts,
  rule,
  email,
  onClose,
}: {
  /** Archived ones too. */
  accounts: AccountDTO[];
  /** When set, the form edits that rule instead of creating a new one. */
  rule?: EditableRule;
  /** An email to write the new rule for. */
  email?: { fromAddress: string; body: string };
  onClose: (saved: boolean) => void;
}) {
  const id = useId();
  const accounts = offeredAccounts(allAccounts, rule?.accountId);
  const form = useForm(id, {
    name: rule?.name ?? "",
    senderMatch: rule?.senderMatch ?? email?.fromAddress ?? "",
    subjectPattern: rule?.subjectPattern ?? "",
    bodyPattern: rule?.bodyPattern ?? EXAMPLE_PATTERN,
    accountId: rule?.accountId ?? accounts[0]?.id ?? "",
    defaultDirection: rule?.defaultDirection ?? "outflow",
    // Kept as typed text so the field can be cleared mid-edit; sent as a number.
    priority: String(rule?.priority ?? 100),
  });
  const [sample, setSample] = useState(email?.body ?? "");
  const { values, bind } = form;

  async function save() {
    const saved = await form.save("/api/parser-rules", rule?.id, {
      ...values,
      subjectPattern: values.subjectPattern || null,
      priority: Number(values.priority),
    });
    if (saved) onClose(true);
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label={rule ? "Save changes" : "Create rule"}
      onCancel={() => onClose(false)}
      className="space-y-3"
    >
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="Rule name"
          required
          autoFocus
          placeholder="e.g. NCB debit alerts"
          {...bind("name")}
        />
        <Field
          label="Sender contains"
          required
          placeholder="alerts@jncb.com"
          {...bind("senderMatch")}
        />
        <Field
          label="Subject pattern (regex, optional)"
          className="amount"
          placeholder="Transaction Alert"
          {...bind("subjectPattern")}
        />
        <SelectField label="Account" required list={accountOptions(accounts)} {...bind("accountId")} />
      </div>

      <TextArea
        label="Body pattern (regex with named groups: amount required; date, merchant, direction optional)"
        required
        className="amount min-h-16 text-xs"
        spellCheck={false}
        {...bind("bodyPattern")}
      />

      <div className="grid grid-cols-2 gap-3">
        <SelectField
          label="Default direction (when the email doesn't say)"
          className="max-w-48"
          list={DIRECTIONS}
          {...bind("defaultDirection")}
        />
        <Field
          label="Priority (lower is tried first)"
          type="number"
          required
          min={0}
          max={10000}
          step={1}
          className="amount max-w-32"
          aria-describedby={`${id}-help`}
          {...bind("priority")}
          hint={
            <p id={`${id}-help`} className="text-xs text-muted mt-1">
              Rules with the same sender and subject are tried in this order until one
              body pattern matches.
            </p>
          }
        />
      </div>

      <TextArea
        label="Test against a sample email body"
        className="min-h-20 text-xs"
        placeholder="Paste a bank alert here to preview extraction…"
        spellCheck={false}
        value={sample}
        onChange={(e) => setSample(e.target.value)}
        hint={
          <div className="mt-2">
            <TesterResult pattern={values.bodyPattern} sample={sample} />
          </div>
        }
      />
    </SaveForm>
  );
}
