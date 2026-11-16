"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock, CheckCircle2, Undo2 } from "lucide-react";
import type { BillDTO } from "@/lib/bills-shared";
import { formatDueDate } from "@/lib/bills-shared";
import { formatMoney } from "@/lib/money";

type Row = {
  key: string;
  bill: BillDTO;
  /** The due date this row is about. */
  date: string;
  state: "overdue" | "due" | "upcoming";
  /** Further unpaid dates for this bill beyond the one shown. */
  more: number;
};

function rows(bills: BillDTO[]): Row[] {
  const due: Row[] = [];
  const settled: Row[] = [];
  for (const bill of bills) {
    // One row per bill, about its oldest unpaid date; Mark paid ticks that one off.
    const first = bill.due[0];
    if (first) {
      due.push({
        key: bill.budgetLineId,
        bill,
        date: first.date,
        state: first.overdue ? "overdue" : "due",
        more: bill.dueCount - 1,
      });
    } else {
      settled.push({ key: bill.budgetLineId, bill, date: bill.nextUnpaid, state: "upcoming", more: 0 });
    }
  }
  due.sort((a, b) => a.date.localeCompare(b.date));
  settled.sort((a, b) => a.date.localeCompare(b.date));
  return [...due, ...settled];
}

export function BillsCard({ bills, today }: { bills: BillDTO[]; today: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mark(row: Row, method: "POST" | "DELETE", date: string) {
    setBusy(row.key);
    setError(null);
    try {
      const res = await fetch(`/api/budget-lines/${row.bill.budgetLineId}/paid`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dueDate: date }),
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
      setBusy(null);
    }
  }

  const all = rows(bills);
  return (
    <div className="card p-0! overflow-hidden">
      <ul className="divide-y divide-border-subtle">
        {all.map((row) => {
          const { bill } = row;
          const last = bill.lastPaid;
          return (
            <li key={row.key} className="flex items-center gap-3 p-3 sm:px-4">
              {row.state === "overdue" ? (
                <AlertTriangle size={18} className="shrink-0 text-negative" aria-hidden />
              ) : row.state === "due" ? (
                <CalendarClock size={18} className="shrink-0 text-warning" aria-hidden />
              ) : last ? (
                <CheckCircle2 size={18} className="shrink-0 text-positive" aria-hidden />
              ) : (
                <CalendarClock size={18} className="shrink-0 text-muted" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium truncate">{bill.name}</div>
                <div className="text-xs text-muted">
                  {row.state === "overdue" && (
                    <span className="text-negative">Overdue since {formatDueDate(row.date, today)}</span>
                  )}
                  {row.state === "due" &&
                    (row.date === today ? (
                      <span className="text-warning">Due today</span>
                    ) : (
                      <span className="text-warning">Due {formatDueDate(row.date, today)}</span>
                    ))}
                  {row.more > 0 && (
                    <span className="text-negative">
                      {" "}
                      · {row.more} more unpaid
                    </span>
                  )}
                  {row.state === "upcoming" &&
                    (last ? (
                      <>
                        Paid
                        {last.paidOn ? ` ${formatDueDate(last.paidOn, today)}` : ""}
                        {last.byMark ? " (ticked off)" : ""} · next due{" "}
                        {formatDueDate(row.date, today)}
                      </>
                    ) : (
                      <>Next due {formatDueDate(row.date, today)}</>
                    ))}
                </div>
              </div>
              <span className="amount text-sm whitespace-nowrap">
                {formatMoney(bill.amount, bill.currency)}
              </span>
              {row.state !== "upcoming" ? (
                <button
                  onClick={() => mark(row, "POST", row.date)}
                  disabled={busy !== null}
                  className="btn-ghost px-2.5! py-1.5! text-xs whitespace-nowrap"
                  aria-label={`Mark ${bill.name} paid for ${formatDueDate(row.date, today)}`}
                >
                  Mark paid
                </button>
              ) : last?.byMark ? (
                <button
                  onClick={() => mark(row, "DELETE", last.date)}
                  disabled={busy !== null}
                  className="btn-ghost p-2!"
                  aria-label={`Undo marking ${bill.name} paid`}
                  title="Undo mark paid"
                >
                  <Undo2 size={15} aria-hidden />
                </button>
              ) : (
                <span className="w-8" aria-hidden />
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="px-4 pb-3 text-sm text-negative">{error}</p>}
    </div>
  );
}
