"use client";

import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import type { AccountDTO } from "@/lib/account-shared";
import { minorToMajor } from "@/lib/money";
import { AMOUNT, Field, SaveForm, SelectField, accountOptions, positiveAmount } from "@/components/fields";
import { DateTimeFields, NoteFields, entryBody, entryValues } from "@/components/entry-fields";
import { useForm } from "@/components/use-form";

type EditableTransfer = {
  groupId: string;
  fromAccountId: string;
  toAccountId: string;
  /** Positive minor units leaving the source, and arriving at the destination. */
  amount: number;
  toAmount: number;
  occurredAt: string;
  description: string | null;
  notes: string | null;
};

export function TransferForm({
  accounts,
  initialFromId,
  initialToId,
  transfer,
  returnTo = "/transactions",
}: {
  accounts: AccountDTO[];
  initialFromId?: string;
  initialToId?: string;
  /** Set to edit an existing transfer instead of making a new one. */
  transfer?: EditableTransfer;
  /** Page to go to after saving. */
  returnTo?: string;
}) {
  const router = useRouter();
  // An account that can't be picked (archived, say) must not be sent unseen.
  const listed = (id?: string) => accounts.find((a) => a.id === id)?.id;
  const otherThan = (id?: string) => accounts.find((a) => a.id !== id)?.id ?? "";
  const fromId = listed(transfer?.fromAccountId ?? initialFromId);
  const toId = listed(transfer?.toAccountId ?? initialToId);

  const form = useForm(
    "tf",
    {
      from: fromId ?? otherThan(toId),
      to: toId ?? otherThan(fromId ?? accounts[0]?.id),
      amount: transfer ? String(minorToMajor(transfer.amount)) : "",
      "to-amount": transfer ? String(minorToMajor(transfer.toAmount)) : "",
      ...entryValues(transfer),
    },
    { to: returnTo }
  );
  const { values, bind, fail, run } = form;
  const from = accounts.find((a) => a.id === values.from);
  const to = accounts.find((a) => a.id === values.to);
  const converts = from?.currency !== to?.currency;

  function save() {
    const amount = positiveAmount(values.amount);
    if (!amount) return fail("Amount must be a positive number.");
    if (from === to) return fail("Source and destination must differ.");
    const toAmount = converts ? positiveAmount(values["to-amount"]) : null;
    if (converts && !toAmount) return fail(`Enter the amount received in ${to?.currency}.`);
    return run(
      transfer ? `/api/transfers/${transfer.groupId}` : "/api/transfers",
      transfer ? "PUT" : "POST",
      { fromAccountId: values.from, toAccountId: values.to, amount, toAmount, ...entryBody(values) },
      "Something went wrong."
    );
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label={transfer ? "Save changes" : "Transfer"}
      onCancel={() => router.back()}
      button="px-5"
      className="space-y-4 max-w-lg"
    >
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
        <SelectField label="From" required list={accountOptions(accounts)} {...bind("from")} />
        <ArrowRight size={18} className="mb-2.5 text-muted" aria-hidden />
        <SelectField label="To" required list={accountOptions(accounts)} {...bind("to")} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field
          label={`Amount (${from?.currency})`}
          min="0.01"
          required
          {...AMOUNT}
          {...bind("amount")}
        />
        {converts && (
          <Field
            label={`Received (${to?.currency})`}
            min="0.01"
            required
            {...AMOUNT}
            {...bind("to-amount")}
          />
        )}
      </div>

      <DateTimeFields bind={bind} />
      <NoteFields bind={bind} placeholder="e.g. Credit card payment" />

      <p className="text-xs text-muted">
        A transfer records two linked entries — money out of the source and into the
        destination — and is excluded from income/expense totals.
      </p>
    </SaveForm>
  );
}
