"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, Pencil, Check, X, RotateCcw } from "lucide-react";
import { LINE_COLOR, CRITICAL_COLOR } from "@/lib/chart-colors";
import { formatMoney, minorToMajor } from "@/lib/money";
import type { BudgetActualRow } from "@/lib/analytics";
import { DECIMAL } from "@/components/fields";
import { BudgetLeft, Button, Meter, Table } from "@/components/ui";
import { closeForm, useSend } from "@/components/use-form";

/**
 * Budget vs actual, one row per category: a table on wide screens, and on
 * phones, where five columns don't fit, a stacked list. The used/limit ratio
 * reads as a meter (a ratio against a limit → meter, not a pie). Nominal rows
 * share one hue; over-budget switches to the status color and is always paired
 * with a text label, never color alone. Each category links to its
 * transactions for `period`.
 *
 * When `isPast` is true, budgeted figures are frozen from that period's saved
 * budget lines; the user can optionally adjust or reset a single category for
 * that past period via an inline control.
 */
export function BudgetActualTable({
  rows,
  currency,
  period,
  isPast,
}: {
  rows: BudgetActualRow[];
  currency: string;
  period: string;
  isPast: boolean;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const { busy, error, fail, run } = useSend();

  function edit(row: BudgetActualRow) {
    setEditingId(row.categoryId);
    setDraft(minorToMajor(row.budgeted).toFixed(2));
    fail(null);
  }

  const close = (categoryId: string) => closeForm(categoryId, () => setEditingId(null));

  function cancel(categoryId: string) {
    fail(null);
    close(categoryId);
  }

  /** null goes back to the saved budget. */
  async function save(categoryId: string, budgeted: number | null) {
    const body = { period, categoryId, budgeted };
    if (await run("/api/budget/actuals", "PATCH", body, "Could not save adjustment.")) {
      close(categoryId);
    }
  }

  function saveDraft(categoryId: string) {
    const budgeted = parseFloat(draft);
    if (!(budgeted >= 0)) return fail("Enter 0 or a positive amount.");
    return save(categoryId, budgeted);
  }

  if (rows.length === 0) {
    return (
      <p className="p-4 text-sm text-muted">
        {isPast
          ? "No budget or spending recorded for this period."
          : "Nothing to compare for this month — add budget lines or record expenses."}
      </p>
    );
  }

  const money = (minor: number) => formatMoney(minor, currency, { code: false });
  const budgeted = rows.reduce((sum, r) => sum + r.budgeted, 0);
  const spent = rows.reduce((sum, r) => sum + r.spent, 0);

  const iconButton = { size: 14, disabled: busy, className: "btn-ghost p-1.5! text-muted" };
  const adjustForm = (row: BudgetActualRow, className: string, inputClass: string) => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void saveDraft(row.categoryId);
      }}
      onKeyDown={(e) => e.key === "Escape" && cancel(row.categoryId)}
      className={`items-center gap-1.5 ${className}`}
    >
      <input
        {...DECIMAL}
        min="0"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        readOnly={busy}
        autoFocus
        aria-label={`Budgeted amount for ${row.name} in ${period}`}
        className={`input amount py-1! px-2! text-xs ${inputClass}`}
      />
      <Button
        icon={Check}
        {...iconButton}
        type="submit"
        className="btn-ghost p-1.5! text-accent"
        aria-label="Save adjustment"
        title="Save"
      />
      {row.overridden && (
        <Button
          icon={RotateCcw}
          {...iconButton}
          onClick={() => save(row.categoryId, null)}
          aria-label="Reset to saved budget"
          title="Reset to saved budget"
        />
      )}
      <Button icon={X} {...iconButton} onClick={() => cancel(row.categoryId)} aria-label="Cancel" title="Cancel" />
    </form>
  );

  const views = rows.map((row) => {
    // Set to 0 by hand is a budget of 0, not a missing one.
    const noBudget = row.budgeted === 0 && !row.overridden;
    const percent = row.budgeted ? (row.spent / row.budgeted) * 100 : row.spent && 100;
    const over = noBudget || row.spent > row.budgeted;
    return {
      row,
      noBudget,
      percent: `${Math.round(percent)}%`,
      left: row.budgeted - row.spent,
      editing: isPast && editingId === row.categoryId,
      href: `/budget/${row.categoryId}?month=${period}&currency=${currency}`,
      meter: (className: string) => (
        <Meter
          percent={percent}
          className={`h-2 ${className}`}
          fill="rounded-full transition-[width] duration-300"
          style={{ backgroundColor: over ? CRITICAL_COLOR : LINE_COLOR, opacity: noBudget ? 0.5 : 1 }}
        />
      ),
      adjusted: row.overridden && (
        <span
          className="text-[10px] font-sans uppercase tracking-wide text-muted border border-border-subtle rounded px-1 py-0.5"
          title="Manually adjusted for this period"
        >
          adj
        </span>
      ),
    };
  });

  return (
    <>
      {error && (
        <div
          role="alert"
          className="px-4 py-2 text-xs border-b border-border-subtle text-negative bg-destructive/10"
        >
          {error}
        </div>
      )}

      <div className="lg:hidden">
        <ul className="divide-y divide-border-subtle">
          {views.map(({ row, noBudget, percent, left, editing, href, meter, adjusted }) => (
            <li key={row.categoryId} className="p-4 space-y-2">
              <Link href={href} className="block space-y-2 cursor-pointer transition-colors duration-150">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium truncate">{row.name}</span>
                  <span className="flex items-center gap-1 text-xs text-muted amount shrink-0">
                    {noBudget ? "no budget" : percent}
                    <ChevronRight size={14} aria-hidden />
                  </span>
                </div>
                {meter("")}
                <div className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="text-muted">
                    <span className="amount text-foreground">{money(row.spent)}</span>
                    {!noBudget && (
                      <>
                        {" "}
                        of <span className="amount">{money(row.budgeted)}</span>
                      </>
                    )}
                    {adjusted && <span className="ml-1.5">{adjusted}</span>}
                  </span>
                  {!noBudget && (
                    <span className="amount shrink-0">
                      <BudgetLeft left={left} money={money} label="left" />
                    </span>
                  )}
                </div>
              </Link>
              {editing && adjustForm(row, "flex pt-1", "flex-1")}
              {isPast && !editing && (
                <div className="flex justify-end">
                  <Button
                    icon={Pencil}
                    size={12}
                    data-opens={row.categoryId}
                    onClick={() => edit(row)}
                    className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground cursor-pointer transition-colors duration-150"
                  >
                    Adjust budget
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="border-t border-border-subtle p-4 space-y-1 text-sm">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Total</span>
            <span className="amount font-semibold">
              {money(spent)} <span className="text-muted font-normal">of</span> {money(budgeted)}
            </span>
          </div>
          <div className="text-right text-xs amount">
            <BudgetLeft left={budgeted - spent} money={money} label="left" />
          </div>
        </div>
      </div>

      <Table
        className="hidden lg:block overflow-x-auto"
        columns={[
          ["Category"],
          [`Budgeted (${currency})`, "text-right whitespace-nowrap"],
          [`Spent (${currency})`, "text-right whitespace-nowrap"],
          [`Left (${currency})`, "text-right whitespace-nowrap"],
          ["Used", "w-40"],
        ]}
        foot={
          <>
            <td className="p-3 text-xs font-semibold uppercase tracking-wide text-muted">Total</td>
            <td className="num-cell font-semibold">{money(budgeted)}</td>
            <td className="num-cell font-semibold">{money(spent)}</td>
            <td className="num-cell font-semibold">
              <BudgetLeft left={budgeted - spent} money={money} />
            </td>
            <td className="p-3" />
          </>
        }
      >
        {views.map(({ row, noBudget, percent, left, editing, href, meter, adjusted }) => (
          <tr key={row.categoryId} className="hover:bg-surface-raised transition-colors duration-150">
            <td className="p-3 font-medium">
              <Link
                href={href}
                className="cursor-pointer hover:text-secondary hover:underline transition-colors duration-150"
              >
                {row.name}
              </Link>
            </td>
            <td className="num-cell">
              {editing ? (
                adjustForm(row, "inline-flex justify-end", "w-28 text-right")
              ) : (
                <span className="inline-flex items-center justify-end gap-1.5">
                  {noBudget ? <span className="text-muted">no budget</span> : money(row.budgeted)}
                  {adjusted}
                  {isPast && (
                    <Button
                      icon={Pencil}
                      size={12}
                      data-opens={row.categoryId}
                      onClick={() => edit(row)}
                      className="cursor-pointer rounded p-1 text-muted hover:text-foreground hover:bg-surface-raised focus-ring transition-colors duration-150"
                      aria-label={`Adjust ${row.name} budget for ${period}`}
                      title={`Adjust ${period} budget`}
                    />
                  )}
                </span>
              )}
            </td>
            <td className="num-cell">{money(row.spent)}</td>
            <td className="num-cell">
              {noBudget ? (
                <span className="text-muted">—</span>
              ) : (
                <BudgetLeft left={left} money={money} />
              )}
            </td>
            <td className="p-3">
              <div className="flex items-center gap-2">
                {meter("flex-1")}
                <span className="text-xs text-muted amount w-10 text-right shrink-0">
                  {noBudget ? "—" : percent}
                </span>
              </div>
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}
