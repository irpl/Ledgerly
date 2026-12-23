"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2, Plus, Landmark, CalendarClock } from "lucide-react";
import type { AccountDTO } from "@/lib/account-shared";
import type { CategoryDTO } from "@/lib/category-shared";
import type {
  BudgetLineDTO,
  IncomePlanDTO,
  FrequencyValue,
  PaymentMethodValue,
  PeriodOption,
  ScheduledChangeDTO,
} from "@/lib/budget-shared";
import {
  FREQUENCIES,
  FREQUENCY_LABELS,
  PAYMENT_METHODS,
  normalizedMonthly,
} from "@/lib/budget-shared";
import { formatMoney, minorToMajor, majorToMinor } from "@/lib/money";
import {
  dayFromISO,
  isoFromDay,
  nextScheduled,
  formatDueDate,
  MIN_DUE_DATE,
  MAX_DUE_DATE,
} from "@/lib/bills-shared";

type LineFormValues = {
  name: string;
  categoryId: string;
  amountStr: string;
  frequency: FrequencyValue;
  paymentMethod: PaymentMethodValue;
  fundingAccountId: string;
  /** "" when the line does not pay down a loan. */
  loanAccountId: string;
  countPast: boolean;
  /** Empty when the whole payment goes to the loan; otherwise the loan comes first. */
  splits: { accountId: string; amountStr: string }[];
  /** "" when the line is not a bill. */
  dueDate: string;
  billMatch: string;
  /** "" applies now; otherwise the coming period it starts in. */
  effectivePeriod: string;
  /** Only used with a coming period: false pauses the line from then. */
  active: boolean;
};

function lineBody(values: LineFormValues, isNew = false) {
  const base = {
    name: values.name,
    categoryId: values.categoryId,
    amount: parseFloat(values.amountStr),
    frequency: values.frequency,
    paymentMethod: values.paymentMethod,
    fundingAccountId: values.fundingAccountId,
    effectivePeriod: values.effectivePeriod || undefined,
  };
  // A scheduled edit carries only what can change later: not loan or bill settings.
  if (values.effectivePeriod && !isNew) return { ...base, active: values.active };
  return {
    ...base,
    loanAccountId: values.loanAccountId || null,
    countPast: values.countPast,
    loanSplits: values.loanAccountId
      ? values.splits.map((s) => ({ accountId: s.accountId, amount: parseFloat(s.amountStr) }))
      : [],
    dueDate: values.dueDate || null,
    billMatch: values.dueDate ? values.billMatch.trim() || null : null,
  };
}

function LoanSplitFields({
  accounts,
  splits,
  loanAccountId,
  onChange,
}: {
  accounts: AccountDTO[];
  splits: LineFormValues["splits"];
  loanAccountId: string;
  onChange: (splits: LineFormValues["splits"]) => void;
}) {
  const update = (i: number, patch: Partial<LineFormValues["splits"][number]>) =>
    onChange(splits.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const add = () =>
    onChange(
      splits.length === 0
        ? [{ accountId: loanAccountId, amountStr: "" }, { accountId: "", amountStr: "" }]
        : [...splits, { accountId: "", amountStr: "" }]
    );

  return (
    <fieldset className="md:col-span-3 space-y-2">
      <legend className="label">Split each payment</legend>
      <p className="text-xs text-muted">
        {splits.length === 0
          ? "The whole payment comes off the loan. Split it to share it between accounts and allow for interest."
          : "Every payment adds these amounts. Loans are also charged a month’s interest at their own rate. The total can differ from the budgeted amount when someone else pays part."}
      </p>
      {splits.map((s, i) => (
        <div key={i} className="flex items-center gap-2">
          <select
            required
            aria-label={`Split account ${i + 1}`}
            value={s.accountId}
            disabled={i === 0}
            onChange={(e) => update(i, { accountId: e.target.value })}
            className="input flex-1"
          >
            <option value="" disabled>
              Pick…
            </option>
            {accounts
              .filter((a) => a.id === s.accountId || !splits.some((o) => o.accountId === a.id))
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
          <input
            required
            type="number"
            step="0.01"
            min="0.01"
            inputMode="decimal"
            aria-label={`Split amount ${i + 1}`}
            value={s.amountStr}
            onChange={(e) => update(i, { amountStr: e.target.value })}
            className="input amount w-36"
            placeholder="0.00"
          />
          <button
            type="button"
            // Without the loan there is no split left to keep.
            onClick={() => onChange(i === 0 ? [] : splits.filter((_, j) => j !== i))}
            className="btn-ghost p-2!"
            aria-label={i === 0 ? "Stop splitting" : `Remove split ${i + 1}`}
          >
            <Trash2 size={15} aria-hidden />
          </button>
        </div>
      ))}
      <button type="button" onClick={add} className="btn-ghost">
        <Plus size={15} aria-hidden />
        {splits.length === 0 ? "Split payment" : "Add account"}
      </button>
    </fieldset>
  );
}

function LineForm({
  categories,
  accounts,
  initial,
  comingPeriods,
  isNew = false,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  categories: CategoryDTO[];
  accounts: AccountDTO[];
  initial: LineFormValues;
  comingPeriods: PeriodOption[];
  isNew?: boolean;
  submitLabel: string;
  busy: boolean;
  onSubmit: (values: LineFormValues) => void;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<LineFormValues>(initial);
  const formId = useId();
  const set = <K extends keyof LineFormValues>(key: K, value: LineFormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  const amount = parseFloat(values.amountStr);
  const currency =
    accounts.find((a) => a.id === values.fundingAccountId)?.currency ?? "JMD";
  const monthlyPreview =
    !Number.isNaN(amount) && amount > 0
      ? normalizedMonthly(majorToMinor(amount), values.frequency)
      : null;
  const loans = accounts.filter((a) => a.type === "loan");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(values);
      }}
      className="grid grid-cols-2 md:grid-cols-3 gap-3"
    >
      <div className="col-span-2 md:col-span-1">
        <label className="label">Name</label>
        <input
          required
          value={values.name}
          onChange={(e) => set("name", e.target.value)}
          className="input"
          placeholder="e.g. Rent, Netflix"
        />
      </div>
      <div>
        <label className="label">Category</label>
        <select
          required
          value={values.categoryId}
          onChange={(e) => set("categoryId", e.target.value)}
          className="input"
        >
          <option value="" disabled>
            Pick…
          </option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">Amount</label>
        <input
          required
          type="number"
          step="0.01"
          min="0.01"
          inputMode="decimal"
          value={values.amountStr}
          onChange={(e) => set("amountStr", e.target.value)}
          className="input amount"
          placeholder="0.00"
        />
      </div>
      <div>
        <label className="label">Frequency</label>
        <select
          value={values.frequency}
          onChange={(e) => set("frequency", e.target.value as FrequencyValue)}
          className="input"
        >
          {FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {FREQUENCY_LABELS[f]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">Paid by</label>
        <select
          value={values.paymentMethod}
          onChange={(e) => set("paymentMethod", e.target.value as PaymentMethodValue)}
          className="input"
        >
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {m === "cash" ? "Cash" : "Credit"}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">Funding account</label>
        <select
          required
          value={values.fundingAccountId}
          onChange={(e) => set("fundingAccountId", e.target.value)}
          className="input"
        >
          <option value="" disabled>
            Pick…
          </option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.currency})
            </option>
          ))}
        </select>
      </div>
      {loans.length > 0 && (
        <div className="col-span-2 md:col-span-3 grid gap-2 md:grid-cols-3 md:items-end">
          <div>
            <label className="label">Pays down loan</label>
            <select
              value={values.loanAccountId}
              onChange={(e) => {
                const loanAccountId = e.target.value;
                // The loan is always the first share; drop it from the others if it was there.
                setValues((v) => ({
                  ...v,
                  loanAccountId,
                  splits: loanAccountId
                    ? v.splits
                        .map((s, i) => (i === 0 ? { ...s, accountId: loanAccountId } : s))
                        .filter((s, i) => i === 0 || s.accountId !== loanAccountId)
                    : [],
                }));
              }}
              className="input"
            >
              <option value="">No loan</option>
              {loans.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
          </div>
          {values.loanAccountId && (
            <label className="md:col-span-2 flex items-start gap-2 text-sm cursor-pointer py-2">
              <input
                type="checkbox"
                checked={values.countPast}
                onChange={(e) => set("countPast", e.target.checked)}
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
          {values.loanAccountId && (
            <LoanSplitFields
              accounts={accounts.filter((a) => a.id !== values.fundingAccountId && a.currency === currency)}
              splits={values.splits}
              loanAccountId={values.loanAccountId}
              onChange={(splits) => set("splits", splits)}
            />
          )}
        </div>
      )}
      <div className="col-span-2 md:col-span-3 grid gap-3 md:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${formId}-due`}>
            First due date
          </label>
          <input
            id={`${formId}-due`}
            type="date"
            min={MIN_DUE_DATE}
            max={MAX_DUE_DATE}
            value={values.dueDate}
            onChange={(e) => set("dueDate", e.target.value)}
            className="input"
          />
        </div>
        {values.dueDate && (
          <div className="md:col-span-2">
            <label className="label" htmlFor={`${formId}-match`}>
              Paid to (vendor name in the bank alert)
            </label>
            <input
              id={`${formId}-match`}
              value={values.billMatch}
              onChange={(e) => set("billMatch", e.target.value)}
              className="input"
              placeholder="e.g. JPS"
              maxLength={100}
            />
          </div>
        )}
        <p className="md:col-span-3 text-xs text-muted -mt-1">
          {values.dueDate
            ? "Set this to the next bill you haven't paid; later due dates follow the frequency. A confirmed payment whose vendor or description contains the name above ticks the bill off. Leave the name blank to tick bills off by hand."
            : "Optional. Add a due date to get reminded on the dashboard when this bill is due and not yet paid."}
        </p>
      </div>
      <div className="col-span-2 md:col-span-3 grid gap-3 md:grid-cols-3 items-end">
        <div>
          <label className="label" htmlFor={`${formId}-from`}>
            Starts
          </label>
          <select
            id={`${formId}-from`}
            value={values.effectivePeriod}
            onChange={(e) => set("effectivePeriod", e.target.value)}
            className="input"
          >
            <option value="">Now (this period)</option>
            {comingPeriods.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        {values.effectivePeriod && !isNew && (
          <>
            <label className="flex items-center gap-2 text-sm md:pb-2.5">
              <input
                type="checkbox"
                checked={!values.active}
                onChange={(e) => set("active", !e.target.checked)}
              />
              Pause from then
            </label>
            <p className="md:col-span-3 text-xs text-muted -mt-1">
              Loan and due-date settings aren&apos;t part of a scheduled change.
            </p>
          </>
        )}
      </div>
      <div className="col-span-2 md:col-span-3 flex items-center gap-3">
        <button type="submit" disabled={busy} className="btn-primary">
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn-ghost">
            Cancel
          </button>
        )}
        {monthlyPreview !== null && (
          <span className="text-sm text-muted">
            ≈ <span className="amount">{formatMoney(monthlyPreview, currency)}</span>/mo
          </span>
        )}
      </div>
    </form>
  );
}

/** Name, Category, Frequency, Paid by, Account, Amount, Monthly, Actions. */
const BUDGET_LINE_COLUMNS = 8;

function BudgetLineRow({
  line,
  categories,
  accounts,
  showCurrency,
  onChanged,
  today,
  scheduled,
  comingPeriods,
}: {
  scheduled: ScheduledChangeDTO[];
  comingPeriods: PeriodOption[];
  /** Server's local date, so server and browser render the same text. */
  today: string;
  line: BudgetLineDTO;
  categories: CategoryDTO[];
  accounts: AccountDTO[];
  /** False when the column header already states the currency. */
  showCurrency: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(values: LineFormValues) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/budget-lines/${line.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(lineBody(values)),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "Failed to save.");
      return;
    }
    setEditing(false);
    onChanged();
  }

  async function toggleActive() {
    setBusy(true);
    await fetch(`/api/budget-lines/${line.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !line.active }),
    });
    setBusy(false);
    onChanged();
  }

  async function cancelScheduled(period: string) {
    setBusy(true);
    const res = await fetch(`/api/budget-lines/${line.id}/scheduled/${period}`, {
      method: "DELETE",
    });
    setBusy(false);
    if (res.ok) onChanged();
  }

  async function remove() {
    if (!window.confirm(`Delete budget line "${line.name}"?`)) return;
    setBusy(true);
    const res = await fetch(`/api/budget-lines/${line.id}`, { method: "DELETE" });
    setBusy(false);
    if (res.ok) onChanged();
  }

  if (editing) {
    return (
      <tr>
        <td colSpan={BUDGET_LINE_COLUMNS} className="p-4 space-y-2">
          <LineForm
            categories={categories}
            accounts={accounts}
            initial={{
              name: line.name,
              categoryId: line.categoryId,
              amountStr: String(minorToMajor(line.amount)),
              frequency: line.frequency,
              paymentMethod: line.paymentMethod,
              fundingAccountId: line.fundingAccountId,
              loanAccountId: line.loanAccountId ?? "",
              countPast: line.loanCountsPast,
              splits: line.loanSplits
                .map((s) => ({ accountId: s.accountId, amountStr: String(minorToMajor(s.amount)) }))
                .sort((a, b) => Number(b.accountId === line.loanAccountId) - Number(a.accountId === line.loanAccountId)),
              dueDate: line.dueDate ?? "",
              billMatch: line.billMatch ?? "",
              effectivePeriod: "",
              active: true,
            }}
            comingPeriods={comingPeriods}
            submitLabel="Save"
            busy={busy}
            onSubmit={save}
            onCancel={() => setEditing(false)}
          />
          {error && <p className="text-sm text-negative">{error}</p>}
        </td>
      </tr>
    );
  }

  const paidBy = line.paymentMethod === "cash" ? "Cash" : "Credit";
  const actions = (
    <>
      <button
        onClick={toggleActive}
        disabled={busy}
        className="btn-ghost px-2.5! py-1.5! text-xs"
      >
        {line.active ? "Pause" : "Resume"}
      </button>
      <button
        onClick={() => setEditing(true)}
        className="btn-ghost p-2!"
        aria-label={`Edit ${line.name}`}
      >
        <Pencil size={15} aria-hidden />
      </button>
      <button
        onClick={remove}
        disabled={busy}
        className="btn-danger p-2!"
        aria-label={`Delete ${line.name}`}
      >
        <Trash2 size={15} aria-hidden />
      </button>
    </>
  );

  // Phones get two cells: the name with details and actions stacked under it,
  // and the monthly figure. The detail columns only appear from lg up (md still has the sidebar).
  return (
    <tr
      className={`hover:bg-surface-raised transition-colors duration-150 ${
        line.active ? "" : "opacity-50"
      }`}
    >
      <td className="p-3">
        <span className="font-medium">{line.name}</span>
        {!line.active && (
          <span className="ml-2 text-xs rounded bg-surface-raised px-1.5 py-0.5 text-muted">
            paused
          </span>
        )}
        {line.loanAccountName && (
          <span className="mt-1 flex items-center gap-1 text-xs text-secondary">
            <Landmark size={12} aria-hidden />
            {line.loanSplits.length > 0
              ? `Split between ${line.loanSplits.map((s) => s.accountName).join(", ")}`
              : `Pays down ${line.loanAccountName}`}
          </span>
        )}
        {line.dueDate && (
          <span className="mt-1 flex items-center gap-1 text-xs text-secondary">
            <CalendarClock size={12} aria-hidden />
            Next due{" "}
            {formatDueDate(
              isoFromDay(nextScheduled(dayFromISO(line.dueDate), line.frequency, dayFromISO(today))),
              today
            )}
            {line.billMatch ? ` · paid to “${line.billMatch}”` : " · ticked off by hand"}
          </span>
        )}
        {scheduled.map((s) => (
          <span key={s.period} className="mt-1 flex items-center gap-1 text-xs text-secondary">
            <CalendarClock size={12} aria-hidden />
            From {formatDueDate(s.starts, today)}:{" "}
            {s.active
              ? `${formatMoney(s.normalizedMonthly, line.fundingAccountCurrency, { code: showCurrency })}/mo`
              : "paused"}
            <button
              type="button"
              onClick={() => cancelScheduled(s.period)}
              disabled={busy}
              className="ml-1 underline cursor-pointer hover:text-foreground"
              aria-label={`Cancel the change to ${line.name} from ${s.starts}`}
            >
              Cancel
            </button>
          </span>
        ))}
        <div className="lg:hidden mt-1 text-xs text-muted">
          {line.categoryName} · {paidBy} · {line.fundingAccountName}
          <br />
          <span className="amount">
            {formatMoney(line.amount, line.fundingAccountCurrency, { code: showCurrency })}
          </span>{" "}
          {FREQUENCY_LABELS[line.frequency].toLowerCase()}
        </div>
        <div className="lg:hidden mt-2 flex items-center gap-2">{actions}</div>
      </td>
      <td className="hidden lg:table-cell p-3 text-muted">{line.categoryName}</td>
      <td className="hidden lg:table-cell p-3 text-muted">{FREQUENCY_LABELS[line.frequency]}</td>
      <td className="hidden lg:table-cell p-3 text-muted">{paidBy}</td>
      <td className="hidden lg:table-cell p-3 text-muted">{line.fundingAccountName}</td>
      <td className="hidden lg:table-cell p-3 text-right amount whitespace-nowrap">
        {formatMoney(line.amount, line.fundingAccountCurrency, { code: showCurrency })}
      </td>
      <td className="p-3 text-right align-top lg:align-middle font-semibold amount whitespace-nowrap">
        {formatMoney(line.normalizedMonthly, line.fundingAccountCurrency, {
          code: showCurrency,
        })}
      </td>
      <td className="hidden lg:table-cell p-3">
        <div className="flex items-center justify-end gap-2">{actions}</div>
      </td>
    </tr>
  );
}

/** Label, Monthly, Actions. */
const INCOME_COLUMNS = 3;

function IncomeRow({ item, onChanged }: { item: IncomePlanDTO; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);
  const [amountStr, setAmountStr] = useState(String(minorToMajor(item.monthlyAmount)));
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch(`/api/income-plan/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label, monthlyAmount: parseFloat(amountStr) }),
    });
    setBusy(false);
    if (res.ok) {
      setEditing(false);
      onChanged();
    }
  }

  async function remove() {
    if (!window.confirm(`Delete income "${item.label}"?`)) return;
    setBusy(true);
    const res = await fetch(`/api/income-plan/${item.id}`, { method: "DELETE" });
    setBusy(false);
    if (res.ok) onChanged();
  }

  if (editing) {
    return (
      <tr>
        <td colSpan={INCOME_COLUMNS} className="p-3">
          <form onSubmit={save} className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-40">
              <label className="label">Label</label>
              <input required value={label} onChange={(e) => setLabel(e.target.value)} className="input" />
            </div>
            <div className="w-40">
              <label className="label">Monthly</label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="input amount"
              />
            </div>
            <button type="submit" disabled={busy} className="btn-primary">
              Save
            </button>
            <button type="button" onClick={() => setEditing(false)} className="btn-ghost">
              Cancel
            </button>
          </form>
        </td>
      </tr>
    );
  }

  return (
    <tr className="hover:bg-surface-raised transition-colors duration-150">
      <td className="p-3 font-medium">{item.label}</td>
      <td className="p-3 text-right font-semibold amount amount-positive whitespace-nowrap">
        {formatMoney(item.monthlyAmount, "JMD", { code: false })}
      </td>
      <td className="p-3">
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={() => setEditing(true)}
            className="btn-ghost p-2!"
            aria-label={`Edit ${item.label}`}
          >
            <Pencil size={15} aria-hidden />
          </button>
          <button onClick={remove} disabled={busy} className="btn-danger p-2!" aria-label={`Delete ${item.label}`}>
            <Trash2 size={15} aria-hidden />
          </button>
        </div>
      </td>
    </tr>
  );
}

export function BudgetManager({
  budgetLines,
  incomePlan,
  categories,
  accounts,
  today,
  scheduled,
  comingPeriods,
}: {
  scheduled: ScheduledChangeDTO[];
  comingPeriods: PeriodOption[];
  budgetLines: BudgetLineDTO[];
  incomePlan: IncomePlanDTO[];
  categories: CategoryDTO[];
  accounts: AccountDTO[];
  /** "YYYY-MM-DD", the server's local date. */
  today: string;
}) {
  const router = useRouter();
  const [showLineForm, setShowLineForm] = useState(false);
  const [showIncomeForm, setShowIncomeForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incomeLabel, setIncomeLabel] = useState("");
  const [incomeAmountStr, setIncomeAmountStr] = useState("");

  const refresh = () => router.refresh();

  // With one currency across the table, the header states it once and the rows
  // drop the code; a total row only makes sense in that case too.
  const tableCurrencies = new Set(budgetLines.map((l) => l.fundingAccountCurrency));
  const tableCurrency = tableCurrencies.size === 1 ? budgetLines[0].fundingAccountCurrency : null;
  const activeLines = budgetLines.filter((l) => l.active);
  const plannedTotal =
    tableCurrency && activeLines.length > 0
      ? {
          amount: activeLines.reduce((sum, l) => sum + l.normalizedMonthly, 0),
          currency: tableCurrency,
        }
      : null;
  const incomeTotal = incomePlan.reduce((sum, i) => sum + i.monthlyAmount, 0);

  async function createLine(values: LineFormValues) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/budget-lines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(lineBody(values, true)),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "Failed to create.");
      return;
    }
    setShowLineForm(false);
    refresh();
  }

  async function createIncome(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/income-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: incomeLabel, monthlyAmount: parseFloat(incomeAmountStr) }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error ?? "Failed to create.");
      return;
    }
    setIncomeLabel("");
    setIncomeAmountStr("");
    setShowIncomeForm(false);
    refresh();
  }

  return (
    <div className="space-y-8">
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-muted uppercase tracking-wide">
            Budget lines
          </h2>
          <button onClick={() => setShowLineForm((s) => !s)} className="btn-primary">
            <Plus size={16} aria-hidden />
            Budget line
          </button>
        </div>

        {showLineForm && (
          <div className="card mb-4">
            <LineForm
              categories={categories}
              accounts={accounts}
              initial={{
                name: "",
                categoryId: categories[0]?.id ?? "",
                amountStr: "",
                frequency: "monthly",
                paymentMethod: "cash",
                fundingAccountId: accounts[0]?.id ?? "",
                loanAccountId: "",
                countPast: false,
                splits: [],
                dueDate: "",
                billMatch: "",
                effectivePeriod: "",
                active: true,
              }}
              comingPeriods={comingPeriods}
              isNew
              submitLabel="Add line"
              busy={busy}
              onSubmit={createLine}
              onCancel={() => setShowLineForm(false)}
            />
            {error && <p className="mt-2 text-sm text-negative">{error}</p>}
          </div>
        )}

        {budgetLines.length === 0 ? (
          <p className="text-muted text-sm">
            No budget lines yet — add your recurring planned expenses.
          </p>
        ) : (
          <div className="card p-0! overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border-subtle text-left text-xs uppercase tracking-wide text-muted">
                  <th className="p-3 font-semibold">Name</th>
                  <th className="hidden lg:table-cell p-3 font-semibold">Category</th>
                  <th className="hidden lg:table-cell p-3 font-semibold">Frequency</th>
                  <th className="hidden lg:table-cell p-3 font-semibold whitespace-nowrap">
                    Paid by
                  </th>
                  <th className="hidden lg:table-cell p-3 font-semibold">Account</th>
                  <th className="hidden lg:table-cell p-3 font-semibold text-right whitespace-nowrap">
                    Amount{tableCurrency && ` (${tableCurrency})`}
                  </th>
                  <th className="p-3 font-semibold text-right whitespace-nowrap">
                    Per month{tableCurrency && ` (${tableCurrency})`}
                  </th>
                  <th className="hidden lg:table-cell p-3" aria-label="Actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {budgetLines.map((line) => (
                  <BudgetLineRow
                    key={line.id}
                    line={line}
                    categories={categories}
                    accounts={accounts}
                    showCurrency={tableCurrency === null}
                    onChanged={refresh}
                    today={today}
                    scheduled={scheduled.filter((s) => s.budgetLineId === line.id)}
                    comingPeriods={comingPeriods}
                  />
                ))}
              </tbody>
              {plannedTotal && (
                <tfoot>
                  <tr className="border-t border-border-subtle">
                    <td className="lg:hidden p-3 text-xs font-semibold uppercase tracking-wide text-muted">
                      Total planned / mo
                    </td>
                    <td
                      className="hidden lg:table-cell p-3 text-xs font-semibold uppercase tracking-wide text-muted"
                      colSpan={6}
                    >
                      Total planned / mo
                    </td>
                    <td className="p-3 text-right font-semibold amount whitespace-nowrap">
                      {formatMoney(plannedTotal.amount, plannedTotal.currency, { code: false })}
                    </td>
                    <td className="hidden lg:table-cell p-3" />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-muted uppercase tracking-wide">
            Planned income
          </h2>
          <button onClick={() => setShowIncomeForm((s) => !s)} className="btn-primary">
            <Plus size={16} aria-hidden />
            Income
          </button>
        </div>

        {showIncomeForm && (
          <form onSubmit={createIncome} className="card mb-4 flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-40">
              <label htmlFor="income-label" className="label">
                Label
              </label>
              <input
                id="income-label"
                required
                value={incomeLabel}
                onChange={(e) => setIncomeLabel(e.target.value)}
                className="input"
                placeholder="e.g. Salary"
              />
            </div>
            <div className="w-40">
              <label htmlFor="income-amount" className="label">
                Monthly
              </label>
              <input
                id="income-amount"
                required
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={incomeAmountStr}
                onChange={(e) => setIncomeAmountStr(e.target.value)}
                className="input amount"
                placeholder="0.00"
              />
            </div>
            <button type="submit" disabled={busy} className="btn-primary">
              Add
            </button>
            <button type="button" onClick={() => setShowIncomeForm(false)} className="btn-ghost">
              Cancel
            </button>
          </form>
        )}

        {incomePlan.length === 0 ? (
          <p className="text-muted text-sm">
            No planned income yet — add salary and other regular income.
          </p>
        ) : (
          <div className="card p-0! overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border-subtle text-left text-xs uppercase tracking-wide text-muted">
                  <th className="p-3 font-semibold">Source</th>
                  <th className="p-3 font-semibold text-right whitespace-nowrap">
                    Per month (JMD)
                  </th>
                  <th className="p-3" aria-label="Actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {incomePlan.map((item) => (
                  <IncomeRow key={item.id} item={item} onChanged={refresh} />
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border-subtle">
                  <td className="p-3 text-xs font-semibold uppercase tracking-wide text-muted">
                    Total income / mo
                  </td>
                  <td className="p-3 text-right font-semibold amount amount-positive whitespace-nowrap">
                    {formatMoney(incomeTotal, "JMD", { code: false })}
                  </td>
                  <td className="p-3" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
