"use client";

import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import type { AccountDTO } from "@/lib/account-shared";
import type { CategoryDTO } from "@/lib/category-shared";
import type { TransactionDTO, VendorSuggestion } from "@/lib/transaction-shared";
import { minorToMajor } from "@/lib/money";
import { send } from "@/lib/send";
import {
  AMOUNT,
  Field,
  SaveForm,
  CategoryOptions,
  SelectField,
  accountOptions,
  positiveAmount,
} from "@/components/fields";
import { DateTimeFields, NoteFields, entryBody, entryValues } from "@/components/entry-fields";
import { Button } from "@/components/ui";
import { useForm } from "@/components/use-form";

const DIRECTIONS = [
  {
    value: "out",
    label: "Money out",
    icon: ArrowUpRight,
    chosen: "border-destructive/60 bg-destructive/15 text-negative",
  },
  {
    value: "in",
    label: "Money in",
    icon: ArrowDownLeft,
    chosen: "border-accent/60 bg-accent/15 text-positive",
  },
] as const;

export function TransactionForm({
  accounts,
  categories,
  vendors,
  transaction,
  alert,
  returnTo = "/transactions",
}: {
  accounts: AccountDTO[];
  categories: CategoryDTO[];
  /** Vendors used before, to suggest. */
  vendors: VendorSuggestion[];
  transaction?: TransactionDTO;
  /** A bank alert that this new transaction records, and what it says. */
  alert?: {
    id: string;
    occurredAt: string;
    description: string;
    notes: null;
    accountId?: string;
    direction: "in" | "out";
  };
  /** Page to go to after saving. */
  returnTo?: string;
}) {
  const router = useRouter();
  // Opened from Review via "Edit first": saving can confirm it in the same step.
  const isPending = transaction?.status === "pending_review";
  const form = useForm(
    "txn",
    {
      direction: transaction ? (transaction.amount >= 0 ? "in" : "out") : (alert?.direction ?? "out"),
      account: transaction?.accountId ?? alert?.accountId ?? accounts[0]?.id ?? "",
      amount: transaction ? String(Math.abs(minorToMajor(transaction.amount))) : "",
      category: transaction?.categoryId ?? "",
      vendor: transaction?.vendorName ?? "",
      ...entryValues(transaction ?? alert),
    },
    { to: isPending ? "/review" : returnTo }
  );
  const { values, set, bind, fail, attempt } = form;
  const { direction, account, category } = values;

  const wrongKind = direction === "out" ? "income" : "expense";

  function nameVendor(name: string) {
    // The category last used with a vendor fills in only if none is chosen yet.
    const remembered = vendors.find((v) => v.name === name)?.defaultCategoryId;
    const fits = categories.some((c) => c.id === remembered && c.kind !== wrongKind);
    set({ vendor: name, category: category || (fits && remembered) || "" });
  }

  function save(e: FormEvent) {
    const amount = positiveAmount(values.amount);
    if (!amount) return fail("Amount must be a positive number.");
    if (!account) return fail("Pick an account.");
    const { submitter } = e.nativeEvent as SubmitEvent;
    const button = (submitter as HTMLButtonElement | null)?.value;
    const confirmAfterSave = isPending && button === "confirm";
    const url = transaction ? `/api/transactions/${transaction.id}` : "/api/transactions";
    const body = {
      accountId: account,
      amount,
      direction,
      categoryId: category || null,
      vendorName: values.vendor || null,
      ...entryBody(values),
      ...(!transaction && { rawEmailId: alert?.id, allowDuplicate: button === "duplicate" }),
    };
    return attempt(async () => {
      const saved = await send(url, transaction ? "PATCH" : "POST", body, "Something went wrong.");
      if (saved.error !== null || !confirmAfterSave) return saved;
      const confirmed = await send(`${url}/confirm`, "POST", undefined, "unknown error");
      if (confirmed.error === null) return confirmed;
      const reason = confirmed.error.replace(/\.$/, "");
      return { data: null, error: `Changes saved, but confirming failed: ${reason}.` };
    });
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label={isPending ? "Save & confirm" : transaction ? "Save changes" : "Add transaction"}
      value={isPending ? "confirm" : undefined}
      onCancel={() => router.back()}
      middle={
        <>
          {isPending && (
            <button type="submit" value="save" disabled={form.busy} className="btn-ghost px-5">
              Save, keep in review
            </button>
          )}
          {form.errorField === "allowDuplicate" && (
            <button type="submit" value="duplicate" disabled={form.busy} className="btn-ghost px-5">
              Add it anyway
            </button>
          )}
        </>
      }
      button="px-5"
      className="space-y-4 max-w-lg"
    >
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Direction">
        {DIRECTIONS.map(({ value, label, icon, chosen }) => (
          <Button
            key={value}
            icon={icon}
            role="radio"
            aria-checked={direction === value}
            onClick={() => set({ direction: value })}
            className={`btn justify-center border ${
              direction === value ? chosen : "border-border-strong text-muted hover:bg-surface-raised"
            }`}
          >
            {label}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <SelectField label="Account" required list={accountOptions(accounts)} {...bind("account")} />
        <Field
          label={`Amount (${accounts.find((a) => a.id === account)?.currency})`}
          min="0.01"
          required
          {...AMOUNT}
          {...bind("amount")}
        />
      </div>

      <DateTimeFields bind={bind} />

      <div className="grid grid-cols-2 gap-4">
        <Field
          label="Vendor"
          placeholder="e.g. Google"
          autoComplete="off"
          list="vendor-names"
          {...bind("vendor")}
          onChange={(e) => nameVendor(e.target.value)}
          hint={
            <datalist id="vendor-names">
              {vendors.map((v) => (
                <option key={v.id} value={v.name} />
              ))}
            </datalist>
          }
        />
        <SelectField label="Category" {...bind("category")}>
          <option value="">— none —</option>
          <CategoryOptions categories={categories} moneyIn={direction === "in"} chosen={category} />
        </SelectField>
      </div>

      <NoteFields bind={bind} placeholder="What was this for?" />
    </SaveForm>
  );
}
