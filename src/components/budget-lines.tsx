"use client";

import { useState, type ReactNode } from "react";
import { Landmark, CalendarClock, type LucideIcon } from "lucide-react";
import type { AccountDTO } from "@/lib/account-shared";
import type { CategoryDTO } from "@/lib/category-shared";
import type { BudgetLineDTO, ScheduledChange } from "@/lib/budget-shared";
import { FREQUENCY_LABELS } from "@/lib/budget-shared";
import { dayFromISO, isoFromDay, nextScheduled, formatDueDate } from "@/lib/bills-shared";
import { formatMoney } from "@/lib/money";
import { AddSection } from "@/components/add-section";
import { BudgetLineForm, PAYMENT_LABELS } from "@/components/budget-line-form";
import type { Option } from "@/components/fields";
import { RowActions, Table, Tag } from "@/components/ui";
import { closeForm, useSend } from "@/components/use-form";

type Shared = {
  categories: CategoryDTO[];
  accounts: AccountDTO[];
  /** "YYYY-MM-DD", the server's local date, so server and browser render the same text. */
  today: string;
  /** The coming budget periods a change can start in. */
  coming: Option[];
  /** Changes still to come, soonest first. */
  scheduled: ScheduledChange[];
};

/** Only from lg up: md still has the sidebar. */
const WIDE = "hidden lg:table-cell";

function Note({ Icon, children }: { Icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="mt-1 flex items-center gap-1 text-xs text-secondary">
      <Icon size={12} className="shrink-0" aria-hidden />
      {children}
    </span>
  );
}

function BudgetLineRow({
  line,
  showCurrency,
  columns,
  today,
  scheduled,
  ...choices
}: Shared & {
  line: BudgetLineDTO;
  /** False when the column header already states the currency. */
  showCurrency: boolean;
  columns: number;
}) {
  const [editing, setEditing] = useState(false);
  const { busy, run, confirmDelete } = useSend({ alert: true });
  const url = `/api/budget-lines/${line.id}`;

  if (editing) {
    return (
      <tr>
        <td colSpan={columns} className="p-4">
          <BudgetLineForm line={line} {...choices} onClose={() => closeForm(line.id, () => setEditing(false))} />
        </td>
      </tr>
    );
  }

  const money = (minor: number) =>
    formatMoney(minor, line.fundingAccountCurrency, { code: showCurrency });
  const nextDue = (first: string) =>
    formatDueDate(
      isoFromDay(nextScheduled(dayFromISO(first), line.frequency, dayFromISO(today))),
      today
    );
  const paidBy = PAYMENT_LABELS[line.paymentMethod];
  const frequency = FREQUENCY_LABELS[line.frequency];
  const actions = (
    <>
      <button
        onClick={() => run(url, "PATCH", { active: !line.active })}
        disabled={busy}
        className="btn-ghost px-2.5! py-1.5! text-xs"
      >
        {line.active ? "Pause" : "Resume"}
      </button>
      <RowActions
        id={line.id}
        name={line.name}
        busy={busy}
        onEdit={() => setEditing(true)}
        onDelete={() => confirmDelete(url, `Delete budget line "${line.name}"?`)}
      />
    </>
  );

  // Phones get two cells: the name with details and actions stacked under it,
  // and the monthly figure.
  return (
    <tr
      className={`hover:bg-surface-raised transition-colors duration-150 ${
        line.active ? "" : "text-muted"
      }`}
    >
      <td className="p-3">
        <span className="font-medium">{line.name}</span>
        {!line.active && <Tag>paused</Tag>}
        {line.loanAccountName && (
          <Note Icon={Landmark}>
            {line.loanSplits.length > 0
              ? `Split between ${line.loanSplits.map((split) => split.accountName).join(", ")}`
              : `Pays down ${line.loanAccountName}`}
          </Note>
        )}
        {line.dueDate && (
          <Note Icon={CalendarClock}>
            {line.active ? `Next due ${nextDue(line.dueDate)}` : "No reminders while paused"}
            {line.billMatch ? ` · paid to “${line.billMatch}”` : " · ticked off by hand"}
          </Note>
        )}
        {scheduled
          .filter((change) => change.budgetLineId === line.id)
          .map(({ period, starts, active, normalizedMonthly }) => (
            <Note key={period} Icon={CalendarClock}>
              From {formatDueDate(starts, today)}:{" "}
              {active ? `${money(normalizedMonthly)}/mo` : "paused"}
              <button
                type="button"
                onClick={() => run(`${url}/scheduled`, "DELETE", { period })}
                disabled={busy}
                className="ml-1 rounded underline cursor-pointer hover:text-foreground focus-ring"
                aria-label={`Cancel the change to ${line.name} from ${formatDueDate(starts, today)}`}
              >
                Cancel
              </button>
            </Note>
          ))}
        <div className="lg:hidden mt-1 text-xs text-muted">
          {line.categoryName} · {paidBy} · {line.fundingAccountName}
          <br />
          <span className="amount">{money(line.amount)}</span> {frequency.toLowerCase()}
        </div>
        <div className="lg:hidden mt-2 flex items-center gap-2">{actions}</div>
      </td>
      {[line.categoryName, paidBy, line.fundingAccountName].map((text, i) => (
        <td key={i} className={`${WIDE} p-3 text-muted`}>
          {text}
        </td>
      ))}
      <td className={`${WIDE} num-cell`}>
        {money(line.amount)}
        <div className="font-sans text-xs text-muted">{frequency}</div>
      </td>
      <td className="num-cell align-top lg:align-middle font-semibold">
        {money(line.normalizedMonthly)}
      </td>
      <td className={`${WIDE} p-3`}>
        <div className="flex items-center justify-end gap-2">{actions}</div>
      </td>
    </tr>
  );
}

export function BudgetLines({ lines, ...shared }: Shared & { lines: BudgetLineDTO[] }) {
  // With one currency across the table, the header states it once and the rows
  // drop the code; a total row only makes sense in that case too.
  const [currency, ...others] = new Set(lines.map((l) => l.fundingAccountCurrency));
  const oneCurrency = others.length === 0;
  const unit = oneCurrency ? ` (${currency})` : "";
  const columns = [
    ["Name"],
    ["Category", WIDE],
    ["Paid by", `${WIDE} whitespace-nowrap`],
    ["Account", WIDE],
    [`Amount${unit}`, `${WIDE} text-right whitespace-nowrap`],
    [`Per month${unit}`, "text-right whitespace-nowrap"],
    ["", WIDE],
  ] as const;

  const active = lines.filter((l) => l.active);
  const totalLabel = "p-3 text-xs font-semibold uppercase tracking-wide text-muted";

  return (
    <AddSection
      title="Budget lines"
      add="Budget line"
      form={(close) => <BudgetLineForm {...shared} onClose={close} />}
    >
      {lines.length === 0 ? (
        <p className="text-muted text-sm">
          No budget lines yet — add your recurring planned expenses.
        </p>
      ) : (
        <Table
          columns={columns}
          foot={
            oneCurrency &&
            active.length > 0 && (
              <>
                <td className={`lg:hidden ${totalLabel}`}>Total planned / mo</td>
                <td className={`${WIDE} ${totalLabel}`} colSpan={5}>
                  Total planned / mo
                </td>
                <td className="num-cell font-semibold">
                  {formatMoney(
                    active.reduce((sum, l) => sum + l.normalizedMonthly, 0),
                    currency,
                    { code: false }
                  )}
                </td>
                <td className={`${WIDE} p-3`} />
              </>
            )
          }
        >
          {lines.map((line) => (
            <BudgetLineRow
              key={line.id}
              line={line}
              showCurrency={!oneCurrency}
              columns={columns.length}
              {...shared}
            />
          ))}
        </Table>
      )}
    </AddSection>
  );
}
