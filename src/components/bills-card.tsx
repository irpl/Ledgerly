"use client";

import { AlertTriangle, CalendarClock, CheckCircle2, Undo2 } from "lucide-react";
import type { BillDTO } from "@/lib/bills-shared";
import { formatDueDate } from "@/lib/bills-shared";
import { formatMoney } from "@/lib/money";
import { FormError } from "@/components/fields";
import { Button } from "@/components/ui";
import { useSend } from "@/components/use-form";

/** What one bill's row says, about its oldest unpaid date. */
function describe(bill: BillDTO, today: string) {
  const last = bill.lastPaid;
  const date = formatDueDate(bill.nextUnpaid, today);
  if (bill.nextUnpaid < today) return { Icon: AlertTriangle, color: "text-negative", text: `Overdue since ${date}` };
  if (bill.dueCount > 0) {
    const text = bill.nextUnpaid === today ? "Due today" : `Due ${date}`;
    return { Icon: CalendarClock, color: "text-warning", text };
  }
  if (!last) return { Icon: CalendarClock, color: "text-muted", text: `Next due ${date}` };
  const paidOn = last.paidOn ? ` ${formatDueDate(last.paidOn, today)}` : "";
  const text = `Paid${paidOn}${last.byMark ? " (ticked off)" : ""} · next due ${date}`;
  return { Icon: CheckCircle2, color: "text-positive", text };
}

/** Bills that need paying first, then the rest, each by date. */
const sortKey = (bill: BillDTO) => `${bill.dueCount > 0 ? 0 : 1} ${bill.nextUnpaid}`;

export function BillsCard({ bills, today }: { bills: BillDTO[]; today: string }) {
  const { busy, error, run } = useSend();
  const mark = (bill: BillDTO, method: "POST" | "DELETE", dueDate: string) =>
    run(
      `/api/budget-lines/${bill.budgetLineId}/paid`,
      method,
      { dueDate },
      "Couldn't save that. Try again."
    );

  return (
    <div className="card p-0! overflow-hidden">
      <ul className="divide-y divide-border-subtle">
        {[...bills]
          .sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
          .map((bill) => {
            const { Icon, color, text } = describe(bill, today);
            const due = bill.dueCount > 0;
            const last = bill.lastPaid;
            return (
              <li key={bill.budgetLineId} className="flex items-center gap-3 p-3 sm:px-4">
                <Icon size={18} className={`shrink-0 ${color}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">{bill.name}</div>
                  <div className="text-xs text-muted">
                    <span className={due ? color : ""}>{text}</span>
                    {bill.dueCount > 1 && (
                      <span className="text-negative"> · {bill.dueCount - 1} more unpaid</span>
                    )}
                  </div>
                </div>
                <span className="amount text-sm whitespace-nowrap">
                  {formatMoney(bill.amount, bill.currency)}
                </span>
                {due ? (
                  // Ticks off the date the row is about.
                  <button
                    onClick={() => mark(bill, "POST", bill.nextUnpaid)}
                    disabled={busy}
                    className="btn-ghost px-2.5! py-1.5! text-xs whitespace-nowrap"
                    aria-label={`Mark ${bill.name} paid for ${formatDueDate(bill.nextUnpaid, today)}`}
                  >
                    Mark paid
                  </button>
                ) : last?.byMark ? (
                  <Button
                    icon={Undo2}
                    size={15}
                    onClick={() => mark(bill, "DELETE", last.date)}
                    disabled={busy}
                    className="btn-ghost p-2!"
                    aria-label={`Undo marking ${bill.name} paid`}
                    title="Undo mark paid"
                  />
                ) : (
                  <span className="w-8" aria-hidden />
                )}
              </li>
            );
          })}
      </ul>
      <FormError error={error} className="px-4 pb-3 text-sm" />
    </div>
  );
}
