"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const STATUS: Record<BillOnDay["status"], { label: string; dot: string; text: string }> = {
  overdue: { label: "Overdue", dot: "bg-negative", text: "text-negative" },
  due: { label: "Due soon", dot: "bg-warning", text: "text-warning" },
  upcoming: { label: "Upcoming", dot: "bg-secondary", text: "text-muted" },
  paid: { label: "Paid", dot: "bg-positive", text: "text-positive" },
};

/** A bill in the details panel. */
type Row = BillOnDay & {
  /** Further unpaid dates for this bill beyond the one shown. */
  more: number;
};

/** One row per bill that needs paying, about its oldest unpaid date. */
function needsPaying(bills: BillDTO[]): Row[] {
  return bills
    .flatMap((bill): Row[] => {
      const first = bill.due[0];
      if (!first) return [];
      const status = first.overdue ? "overdue" : "due";
      return [{ bill, date: first.date, status, paid: null, more: bill.dueCount - 1 }];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

function statusText({ status, date, paid }: Row, today: string): string {
  if (status === "paid") {
    return paid?.paidOn ? `Paid ${formatDueDate(paid.paidOn, today)}` : "Paid (ticked off)";
  }
  if (status === "overdue") return `Overdue since ${formatDueDate(date, today)}`;
  return date === today ? "Due today" : `Due ${formatDueDate(date, today)}`;
}

export function BillsCard({ bills, today }: { bills: BillDTO[]; today: string }) {
  const router = useRouter();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function mark(row: Row, method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/budget-lines/${row.bill.budgetLineId}/paid`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dueDate: row.date }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error ?? "Couldn't save that. Try again.");
        return;
      }
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const start = dayFromISO(`${month}-01`);
  const daysInMonth = occurrence(start, "monthly", 1) - start;
  const blanks = (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7; // weeks start on Monday
  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });

  const inMonth = billsInMonth(bills, month, today);
  const rows: Row[] = selected
    ? inMonth.filter((b) => b.date === selected).map((b) => ({ ...b, more: 0 }))
    : needsPaying(bills);
  const next = bills.map((b) => b.nextUnpaid).sort()[0];

  function changeMonth(step: 1 | -1) {
    setMonth(isoFromDay(occurrence(start, "monthly", step)).slice(0, 7));
    setSelected(null);
  }

  return (
    <div className="card p-3! grid gap-3 sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-4">
      <div>
        <div className="mb-1 flex items-center justify-between">
          <button
            type="button"
            onClick={() => changeMonth(-1)}
            className="btn-ghost border-0! p-1.5!"
            aria-label="Previous month"
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <span className="text-sm font-medium" aria-live="polite">
            {monthName}
          </span>
          <button
            type="button"
            onClick={() => changeMonth(1)}
            className="btn-ghost border-0! p-1.5!"
            aria-label="Next month"
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
          {WEEKDAYS.map((d) => (
            <span key={d} className="text-[11px] text-muted" aria-hidden>
              {d[0]}
            </span>
          ))}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const date = isoFromDay(start + i);
            const due = inMonth.filter((b) => b.date === date);
            const cell = `flex h-9 sm:h-7 flex-col items-center justify-center gap-0.5 rounded-md border ${
              date === today ? "border-secondary" : "border-transparent"
            }`;
            const style = i === 0 ? { gridColumnStart: blanks + 1 } : undefined;
            if (due.length === 0) {
              return (
                <span key={date} style={style} className={`${cell} text-muted`}>
                  {i + 1}
                </span>
              );
            }
            return (
              <button
                key={date}
                type="button"
                style={style}
                onClick={() => setSelected(selected === date ? null : date)}
                aria-pressed={selected === date}
                aria-label={`${formatDueDate(date, today)}: ${due
                  .map((b) => `${b.bill.name}, ${STATUS[b.status].label.toLowerCase()}`)
                  .join("; ")}`}
                className={`${cell} cursor-pointer font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary ${
                  selected === date ? "bg-primary/40" : "hover:bg-surface-raised"
                }`}
              >
                {i + 1}
                <span className="flex gap-0.5" aria-hidden>
                  {due.slice(0, 4).map((b) => (
                    <span
                      key={b.bill.budgetLineId}
                      className={`h-1.5 w-1.5 rounded-full ${STATUS[b.status].dot}`}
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
            <li key={row.bill.budgetLineId} className="flex items-center gap-3 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{row.bill.name}</div>
                <div className={`text-xs ${STATUS[row.status].text}`}>
                  {statusText(row, today)}
                  {row.more > 0 && <span className="text-negative"> · {row.more} more unpaid</span>}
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
                  className="btn-ghost px-2.5! py-1.5! text-xs whitespace-nowrap"
                  aria-label={`Mark ${row.bill.name} paid for ${formatDueDate(row.date, today)}`}
                >
                  Mark paid
                </button>
              )}
              {row.paid?.byMark && (
                <button
                  type="button"
                  onClick={() => mark(row, "DELETE")}
                  disabled={busy}
                  className="btn-ghost p-2!"
                  aria-label={`Undo marking ${row.bill.name} paid`}
                  title="Undo mark paid"
                >
                  <Undo2 size={15} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
