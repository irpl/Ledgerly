"use client";

import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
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
  options,
  type Option,
} from "@/components/fields";
import { Button } from "@/components/ui";
import { useForm } from "@/components/use-form";

export const PAYMENT_LABELS = { cash: "Cash", credit: "Credit" };

const PICK = (
  <option value="" disabled>
    Pick…
  </option>
);

type Split = { accountId: string; amount: string };

/** How each payment is shared out. The first share is always the loan's. */
function LoanSplits({
  accounts,
  loanAccountId,
  splits,
  onChange,
}: {
  accounts: AccountDTO[];
  loanAccountId: string;
  splits: Split[];
  onChange: (splits: Split[]) => void;
}) {
  const update = (i: number, changes: Partial<Split>) =>
    onChange(splits.map((split, j) => (j === i ? { ...split, ...changes } : split)));
  const added = [...splits, { accountId: "", amount: "" }];
  return (
    <fieldset className="md:col-span-3 space-y-2">
      <legend className="label">Split each payment</legend>
      <p className="text-xs text-muted">
        {splits.length === 0
          ? "The whole payment comes off the loan. Split it to share it between accounts and allow for interest."
          : "Every payment adds these amounts. Loans are also charged a month’s interest at their own rate. The total can differ from the budgeted amount when someone else pays part."}
      </p>
      {splits.map(({ accountId, amount }, i) => (
        <div key={i} className="flex items-center gap-2">
          <select
            required
            aria-label={`Split account ${i + 1}`}
            value={accountId}
            disabled={i === 0}
            onChange={(e) => update(i, { accountId: e.target.value })}
            className="input h-10.5 py-0! min-w-0 flex-1"
          >
            {PICK}
            {options(
              nameOptions(
                accounts.filter((a) => a.id === accountId || !splits.some((s) => s.accountId === a.id))
              )
            )}
          </select>
          <input
            required
            min="0.01"
            {...AMOUNT}
            aria-label={`Split amount ${i + 1}`}
            value={amount}
            onChange={(e) => update(i, { amount: e.target.value })}
            className="input amount w-32"
          />
          <Button
            icon={Trash2}
            size={15}
            // Without the loan there is no split left to keep.
            onClick={() => onChange(i === 0 ? [] : splits.filter((_, j) => j !== i))}
            className="btn-ghost p-2!"
            aria-label={i === 0 ? "Stop splitting" : `Remove split ${i + 1}`}
          />
        </div>
      ))}
      <Button
        icon={Plus}
        size={15}
        onClick={() =>
          onChange(splits.length > 0 ? added : [{ accountId: loanAccountId, amount: "" }, ...added])
        }
        className="btn-ghost"
      >
        {splits.length === 0 ? "Split payment" : "Add account"}
      </Button>
    </fieldset>
  );
}

/** Add a budget line, or edit `line`: now, or from a coming budget period. */
export function BudgetLineForm({
  line,
  coming,
  categories,
  accounts: allAccounts,
  onClose,
}: {
  line?: BudgetLineDTO;
  coming: Option[];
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
    /** "" for now, or the coming period it starts in. */
    effectivePeriod: "",
  });
  const [countPast, setCountPast] = useState(line?.loanCountsPast ?? false);
  const [pause, setPause] = useState(false);
  const [shares, setShares] = useState(() =>
    (line?.loanSplits ?? [])
      .map(({ accountId, amount }): Split => ({ accountId, amount: String(minorToMajor(amount)) }))
      .sort((a, b) => Number(b.accountId === line?.loanAccountId) - Number(a.accountId === line?.loanAccountId))
  );
  const { values, bind } = form;
  const { effectivePeriod, loanAccountId, dueDate, billMatch, ...basics } = values;
  // A scheduled edit carries only what can change later: not loan or bill settings.
  const later = line && effectivePeriod !== "";

  const amount = parseFloat(values.amount);
  const currency = accounts.find((a) => a.id === values.fundingAccountId)?.currency;

  // The first share follows the loan, and no account is in the split twice or pays itself.
  const splits = (loanAccountId ? shares : [])
    .map((share, i) => (i === 0 ? { ...share, accountId: loanAccountId } : share))
    .filter(({ accountId }, i) => i === 0 || ![loanAccountId, values.fundingAccountId].includes(accountId));

  async function save() {
    const saved = await form.save("/api/budget-lines", line?.id, {
      ...basics,
      amount,
      effectivePeriod: effectivePeriod || undefined,
      ...(later
        ? { active: !pause }
        : {
            countPast,
            loanAccountId: loanAccountId || null,
            loanSplits: splits.map((split) => ({ ...split, amount: parseFloat(split.amount) })),
            dueDate: dueDate || null,
            billMatch: (dueDate && billMatch.trim()) || null,
          }),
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
      <div className="col-span-full grid gap-x-3 gap-y-2 md:grid-cols-3 md:items-end">
        <SelectField label="Starts" list={coming} {...bind("effectivePeriod")}>
          <option value="">Now (this period)</option>
        </SelectField>
        {later && (
          <>
            <label className="flex items-center gap-2 text-sm cursor-pointer py-2">
              <input
                type="checkbox"
                checked={pause}
                onChange={(e) => setPause(e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-primary"
              />
              Pause from then
            </label>
            <p className="md:col-span-3 text-xs text-muted">
              Loan and due-date settings aren&apos;t part of a scheduled change.
            </p>
          </>
        )}
      </div>
      {!later && loans.length > 0 && (
        <div className="col-span-full grid gap-2 md:grid-cols-3 md:items-end">
          <SelectField label="Pays down loan" list={accountOptions(loans)} {...bind("loanAccountId")}>
            <option value="">No loan</option>
          </SelectField>
          {loanAccountId && (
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
          {loanAccountId && (
            <LoanSplits
              accounts={allAccounts.filter(
                (a) =>
                  a.currency === currency &&
                  a.id !== values.fundingAccountId &&
                  (!a.archived || splits.some((split) => split.accountId === a.id))
              )}
              loanAccountId={loanAccountId}
              splits={splits}
              onChange={setShares}
            />
          )}
        </div>
      )}
      {!later && (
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
      )}
    </SaveForm>
  );
}
