"use client";

import { useId, useState } from "react";
import { offeredAccounts, type AccountDTO } from "@/lib/account-shared";
import type { CategoryDTO } from "@/lib/category-shared";
import type { BudgetLineDTO, FrequencyValue } from "@/lib/budget-shared";
import { FREQUENCIES, FREQUENCY_LABELS, PAYMENT_METHODS, normalizedMonthly } from "@/lib/budget-shared";
import { MIN_DUE_DATE, MAX_DUE_DATE } from "@/lib/bills-shared";
import { formatMoney, minorToMajor, majorToMinor } from "@/lib/money";
import {
  AMOUNT,
  Field,
  SaveForm,
  SelectField,
  accountOptions,
  labelOptions,
  nameOptions,
} from "@/components/fields";
import { useForm } from "@/components/use-form";

export const PAYMENT_LABELS = { cash: "Cash", credit: "Credit" };

const PICK = (
  <option value="" disabled>
    Pick…
  </option>
);

/** Add a budget line, or edit `line`. */
export function BudgetLineForm({
  line,
  categories,
  accounts: allAccounts,
  onClose,
}: {
  line?: BudgetLineDTO;
  categories: CategoryDTO[];
  /** Archived ones too. */
  accounts: AccountDTO[];
  onClose: () => void;
}) {
  const accounts = offeredAccounts(allAccounts, line?.fundingAccountId);
  const loans = offeredAccounts(allAccounts, line?.loanAccountId).filter((a) => a.type === "loan");
  const form = useForm(useId(), {
    name: line?.name ?? "",
    categoryId: line?.categoryId ?? categories[0]?.id ?? "",
    amount: line ? String(minorToMajor(line.amount)) : "",
    frequency: line?.frequency ?? "monthly",
    paymentMethod: line?.paymentMethod ?? "cash",
    fundingAccountId: line?.fundingAccountId ?? accounts[0]?.id ?? "",
    /** "" when the line does not pay down a loan. */
    loanAccountId: line?.loanAccountId ?? "",
    /** "" when the line is not a bill. */
    dueDate: line?.dueDate ?? "",
    billMatch: line?.billMatch ?? "",
  });
  const [countPast, setCountPast] = useState(line?.loanCountsPast ?? false);
  const { values, bind } = form;

  const amount = parseFloat(values.amount);
  const currency = accounts.find((a) => a.id === values.fundingAccountId)?.currency;

  async function save() {
    const saved = await form.save("/api/budget-lines", line?.id, {
      ...values,
      amount,
      countPast,
      loanAccountId: values.loanAccountId || null,
      dueDate: values.dueDate || null,
      billMatch: (values.dueDate && values.billMatch.trim()) || null,
    });
    if (saved) onClose();
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label={line ? "Save" : "Add line"}
      busyLabel={line ? "Save" : "Add line"}
      onCancel={onClose}
      extra={
        currency &&
        amount > 0 && (
          <span className="self-center text-sm text-muted">
            ≈{" "}
            <span className="amount">
              {formatMoney(
                normalizedMonthly(majorToMinor(amount), values.frequency as FrequencyValue),
                currency
              )}
            </span>
            /mo
          </span>
        )
      }
      className="grid grid-cols-2 md:grid-cols-3 gap-3 *:last:col-span-full"
      errorClass="col-span-full text-sm"
    >
      <Field
        label="Name"
        box="col-span-2 md:col-span-1"
        required
        autoFocus
        placeholder="e.g. Rent, Netflix"
        {...bind("name")}
      />
      <SelectField label="Category" required list={nameOptions(categories)} {...bind("categoryId")}>
        {PICK}
      </SelectField>
      <Field label="Amount" required min="0.01" {...AMOUNT} {...bind("amount")} />
      <SelectField
        label="Frequency"
        list={labelOptions(FREQUENCIES, FREQUENCY_LABELS)}
        {...bind("frequency")}
      />
      <SelectField
        label="Paid by"
        list={labelOptions(PAYMENT_METHODS, PAYMENT_LABELS)}
        {...bind("paymentMethod")}
      />
      <SelectField
        label="Funding account"
        required
        list={accountOptions(accounts)}
        {...bind("fundingAccountId")}
      >
        {PICK}
      </SelectField>
      {loans.length > 0 && (
        <div className="col-span-full grid gap-2 md:grid-cols-3 md:items-end">
          <SelectField label="Pays down loan" list={accountOptions(loans)} {...bind("loanAccountId")}>
            <option value="">No loan</option>
          </SelectField>
          {values.loanAccountId && (
            <label className="md:col-span-2 flex items-start gap-2 text-sm cursor-pointer py-2">
              <input
                type="checkbox"
                checked={countPast}
                onChange={(e) => setCountPast(e.target.checked)}
                className="mt-0.5 h-4 w-4 cursor-pointer accent-primary"
              />
              <span>
                Also count past transactions in this category toward the loan
                <span className="block text-xs text-muted">
                  Unticked, only transactions dated from the day you link it count.
                </span>
              </span>
            </label>
          )}
        </div>
      )}
      <div className="col-span-full grid gap-3 md:grid-cols-3">
        <Field
          label="First due date"
          type="date"
          min={MIN_DUE_DATE}
          max={MAX_DUE_DATE}
          {...bind("dueDate")}
        />
        {values.dueDate && (
          <Field
            label="Paid to (vendor name in the bank alert)"
            box="md:col-span-2"
            placeholder="e.g. JPS"
            maxLength={100}
            {...bind("billMatch")}
          />
        )}
        <p className="md:col-span-3 text-xs text-muted -mt-1">
          {values.dueDate
            ? "Set this to the next bill you haven't paid; later due dates follow the frequency. A confirmed payment whose vendor or description contains the name above ticks the bill off. Leave the name blank to tick bills off by hand."
            : "Optional. Add a due date to get reminded on the dashboard when this bill is due and not yet paid."}
        </p>
      </div>
    </SaveForm>
  );
}
