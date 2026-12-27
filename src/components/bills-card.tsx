"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Undo2 } from "lucide-react";
import {
  billsInMonth,
  dayFromISO,
  formatDueDate,
  isoFromDay,
  occurrence,
  type BillDTO,
  type BillOnDay,
} from "@/lib/bills-shared";
import { formatMoney } from "@/lib/money";
import { FormError } from "@/components/fields";
import { Button } from "@/components/ui";
import { useSend } from "@/components/use-form";

const STATUS = {
  overdue: { label: "overdue", dot: "bg-negative", text: "text-negative" },
  due: { label: "due soon", dot: "bg-warning", text: "text-warning" },
  upcoming: { label: "upcoming", dot: "bg-secondary", text: "text-muted" },
  paid: { label: "paid", dot: "bg-positive", text: "text-positive" },
};

/** `more` is how many other dates of the bill are unpaid. */
type Row = BillOnDay & { more?: number };

/** One row per bill that needs paying, about its oldest unpaid date. */
const needsPaying = (bills: BillDTO[], today: string): Row[] =>
  bills
    .filter((bill) => bill.dueCount > 0)
    .map((bill) => ({
      bill,
      date: bill.nextUnpaid,
      status: bill.nextUnpaid < today ? ("overdue" as const) : ("due" as const),
      paid: null,
      more: bill.dueCount - 1,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

function statusText({ status, date, paid }: Row, today: string) {
  if (paid) return paid.paidOn ? `Paid ${formatDueDate(paid.paidOn, today)}` : "Paid (ticked off)";
  if (status === "overdue") return `Overdue since ${formatDueDate(date, today)}`;
  return date === today ? "Due today" : `Due ${formatDueDate(date, today)}`;
}

export function BillsCard({ bills, today }: { bills: BillDTO[]; today: string }) {
  const { busy, error, run } = useSend();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(null);

  const mark = ({ bill, date }: Row, method: "POST" | "DELETE") =>
    run(
      `/api/budget-lines/${bill.budgetLineId}/paid`,
      method,
      { dueDate: date },
      "Couldn't save that. Try again."
    );

  const first = new Date(`${month}-01T00:00:00Z`);
  const start = dayFromISO(`${month}-01`);
  const daysInMonth = occurrence(start, "monthly", 1) - start;
  const column = ((first.getUTCDay() + 6) % 7) + 1; // weeks start on Monday

  const inMonth = billsInMonth(bills, month, today);
  const rows: Row[] = selected
    ? inMonth.filter((due) => due.date === selected)
    : needsPaying(bills, today);
  const [next] = bills.map((bill) => bill.nextUnpaid).sort();

  const step = (label: string, icon: typeof ChevronLeft, by: 1 | -1) => (
    <Button
      icon={icon}
      onClick={() => {
        setMonth(isoFromDay(occurrence(start, "monthly", by)).slice(0, 7));
        setSelected(null);
      }}
      className="btn-ghost border-0! p-1.5!"
      aria-label={label}
    />
  );

  return (
    <div className="card p-3! grid gap-3 sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-4">
      <div>
        <div className="mb-1 flex items-center justify-between">
          {step("Previous month", ChevronLeft, -1)}
          <span className="text-sm font-medium" aria-live="polite">
            {first.toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" })}
          </span>
          {step("Next month", ChevronRight, 1)}
        </div>
        <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
          {[..."MTWTFSS"].map((letter, i) => (
            <span key={i} className="text-[11px] text-muted" aria-hidden>
              {letter}
            </span>
          ))}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const date = isoFromDay(start + i);
            const due = inMonth.filter((d) => d.date === date);
            const cell = `flex h-9 sm:h-7 flex-col items-center justify-center gap-0.5 rounded-md border ${
              date === today ? "border-secondary" : "border-transparent"
            }`;
            const style = i === 0 ? { gridColumnStart: column } : undefined;
            if (due.length === 0) {
              return (
                <span key={date} style={style} className={`${cell} text-muted`}>
                  {i + 1}
                </span>
              );
            }
            const names = due.map((d) => `${d.bill.name}, ${STATUS[d.status].label}`).join("; ");
            return (
              <button
                key={date}
                type="button"
                style={style}
                onClick={() => setSelected(selected === date ? null : date)}
                aria-pressed={selected === date}
                aria-label={`${formatDueDate(date, today)}: ${names}`}
                className={`${cell} cursor-pointer font-semibold transition-colors duration-200 focus-ring ${
                  selected === date ? "bg-primary/40" : "hover:bg-surface-raised"
                }`}
              >
                {i + 1}
                <span className="flex gap-0.5" aria-hidden>
                  {due.slice(0, 4).map((d) => (
                    <span
                      key={d.bill.budgetLineId}
                      className={`h-1.5 w-1.5 rounded-full ${STATUS[d.status].dot}`}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-w-0 border-t border-border-subtle pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
        <div className="flex min-h-7 items-center justify-between gap-2 text-xs text-muted">
          <span>{selected ? formatDueDate(selected, today) : "Needs paying"}</span>
          {selected && (
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="btn-ghost border-0! px-2! py-1! text-xs"
            >
              Show what needs paying
            </button>
          )}
        </div>
        {rows.length === 0 && (
          <p className="py-1.5 text-sm">
            Nothing to pay right now.{" "}
            <span className="text-muted">Next bill is due {formatDueDate(next, today)}.</span>
          </p>
        )}
        <ul>
          {rows.map((row) => (
            <li
              key={row.bill.budgetLineId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5"
            >
              <div className="min-w-0 flex-1 basis-26">
                <div className="truncate text-sm font-medium">{row.bill.name}</div>
                <div className={`text-xs ${STATUS[row.status].text}`}>
                  {statusText(row, today)}
                  {!!row.more && <span className="text-negative"> · {row.more} more unpaid</span>}
                </div>
              </div>
              <span className="amount text-sm whitespace-nowrap">
                {formatMoney(row.bill.amount, row.bill.currency)}
              </span>
              {(row.status === "overdue" || row.status === "due") && (
                <button
                  type="button"
                  onClick={() => mark(row, "POST")}
                  disabled={busy}
                  className="btn-ghost ml-auto px-2.5! py-1.5! text-xs whitespace-nowrap"
                  aria-label={`Mark paid: ${row.bill.name}, ${formatDueDate(row.date, today)}`}
                >
                  Mark paid
                </button>
              )}
              {row.paid?.byMark && (
                <Button
                  icon={Undo2}
                  size={15}
                  onClick={() => mark(row, "DELETE")}
                  disabled={busy}
                  className="btn-ghost ml-auto p-2!"
                  aria-label={`Undo marking ${row.bill.name} paid`}
                  title="Undo mark paid"
                />
              )}
            </li>
          ))}
        </ul>
        <FormError error={error} />
      </div>
    </div>
  );
}
