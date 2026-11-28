"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Pencil, Check, X, RotateCcw } from "lucide-react";
import { LINE_COLOR, CRITICAL_COLOR } from "@/lib/chart-colors";
import { formatMoney, minorToMajor } from "@/lib/money";
import type { BudgetActualRow } from "@/lib/analytics";

/**
 * Budget vs actual as a table, one row per category. The used/limit ratio still
 * reads as a meter (a ratio against a limit → meter, not a pie), but it lives in
 * its own column so the money columns stay scannable. Nominal rows share one
 * hue; over-budget switches to the status color and is always paired with a text
 * label, never color alone. Each category links to its transactions for `period`.
 *
 * When `isPast` is true, budgeted figures are frozen from that period's saved
 * budget lines; the user can optionally adjust or reset a single category for
 * that past period via an inline control.
 */
export function BudgetActualTable({
  rows,
  currency,
  period,
  isPast = false,
}: {
  rows: BudgetActualRow[];
  currency: string;
  period: string;
  isPast?: boolean;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEdit(row: BudgetActualRow) {
    setEditingId(row.categoryId);
    setDraft(minorToMajor(row.budgeted).toFixed(2));
    setError(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft("");
    setError(null);
  }

  async function saveOverride(categoryId: string, budgeted: number | null) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/budget/actuals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ period, categoryId, budgeted }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error ?? "Could not save adjustment.");
        return;
      }
      setEditingId(null);
      setDraft("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function submitDraft(categoryId: string) {
    const parsed = parseFloat(draft);
    if (Number.isNaN(parsed) || parsed < 0) {
      setError("Enter 0 or a positive amount.");
      return;
    }
    void saveOverride(categoryId, parsed);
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

  const totals = rows.reduce(
    (acc, r) => ({ budgeted: acc.budgeted + r.budgeted, spent: acc.spent + r.spent }),
    { budgeted: 0, spent: 0 }
  );

  return (
    <>
      {error && (
        <div
          role="alert"
          className="px-4 py-2 text-xs border-b border-border-subtle text-danger bg-danger/10"
        >
          {error}
        </div>
      )}
      <MobileList
        rows={rows}
        totals={totals}
        currency={currency}
        period={period}
        isPast={isPast}
        editingId={editingId}
        draft={draft}
        busy={busy}
        onDraftChange={setDraft}
        onStartEdit={startEdit}
        onCancelEdit={cancelEdit}
        onSubmitDraft={submitDraft}
        onReset={(categoryId) => void saveOverride(categoryId, null)}
      />
      <div className="hidden lg:block overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border-subtle text-left text-xs uppercase tracking-wide text-muted">
              <th className="p-3 font-semibold">Category</th>
              <th className="p-3 font-semibold text-right whitespace-nowrap">
                Budgeted ({currency})
              </th>
              <th className="p-3 font-semibold text-right whitespace-nowrap">Spent ({currency})</th>
              <th className="p-3 font-semibold text-right whitespace-nowrap">Left ({currency})</th>
              <th className="p-3 font-semibold w-40">Used</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {rows.map((row) => {
              const over = row.budgeted > 0 && row.spent > row.budgeted;
              const noBudget = row.budgeted === 0;
              const pct = noBudget ? 100 : Math.min(100, (row.spent / row.budgeted) * 100);
              const remaining = row.budgeted - row.spent;
              const editing = isPast && editingId === row.categoryId;
              return (
                <tr
                  key={row.categoryId}
                  className="hover:bg-surface-raised transition-colors duration-150"
                >
                  <td className="p-3 font-medium">
                    <Link
                      href={categoryHref(row.categoryId, period)}
                      className="cursor-pointer hover:text-secondary hover:underline transition-colors duration-150"
                    >
                      {row.name}
                    </Link>
                  </td>
                  <td className="p-3 text-right amount whitespace-nowrap">
                    {editing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          submitDraft(row.categoryId);
                        }}
                        className="inline-flex items-center justify-end gap-1.5"
                      >
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          disabled={busy}
                          autoFocus
                          aria-label={`Budgeted amount for ${row.name} in ${period}`}
                          className="input amount w-28 py-1! px-2! text-right text-xs"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="btn-ghost p-1.5! text-accent"
                          aria-label="Save adjustment"
                          title="Save"
                        >
                          <Check size={14} aria-hidden />
                        </button>
                        {row.overridden && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void saveOverride(row.categoryId, null)}
                            className="btn-ghost p-1.5! text-muted"
                            aria-label="Reset to saved budget"
                            title="Reset to saved budget"
                          >
                            <RotateCcw size={14} aria-hidden />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={cancelEdit}
                          className="btn-ghost p-1.5! text-muted"
                          aria-label="Cancel"
                          title="Cancel"
                        >
                          <X size={14} aria-hidden />
                        </button>
                      </form>
                    ) : (
                      <span className="inline-flex items-center justify-end gap-1.5">
                        {noBudget ? (
                          <span className="text-muted">no budget</span>
                        ) : (
                          formatMoney(row.budgeted, currency, { code: false })
                        )}
                        {row.overridden && (
                          <span
                            className="text-[10px] font-sans uppercase tracking-wide text-muted border border-border-subtle rounded px-1 py-0.5"
                            title="Manually adjusted for this period"
                          >
                            adj
                          </span>
                        )}
                        {isPast && (
                          <button
                            type="button"
                            onClick={() => startEdit(row)}
                            className="cursor-pointer rounded p-1 text-muted hover:text-foreground hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary transition-colors duration-150"
                            aria-label={`Adjust ${row.name} budget for ${period}`}
                            title={`Adjust ${period} budget`}
                          >
                            <Pencil size={12} aria-hidden />
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-right amount whitespace-nowrap">
                    {formatMoney(row.spent, currency, { code: false })}
                  </td>
                  <td className="p-3 text-right amount whitespace-nowrap">
                    {noBudget ? (
                      <span className="text-muted">—</span>
                    ) : over ? (
                      <span style={{ color: CRITICAL_COLOR }}>
                        over by {formatMoney(-remaining, currency, { code: false })}
                      </span>
                    ) : (
                      formatMoney(remaining, currency, { code: false })
                    )}
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-surface-raised overflow-hidden">
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: over || noBudget ? CRITICAL_COLOR : LINE_COLOR,
                            opacity: noBudget ? 0.5 : 1,
                          }}
                        />
                      </div>
                      <span className="text-xs text-muted amount w-10 text-right shrink-0">
                        {noBudget ? "—" : `${Math.round((row.spent / row.budgeted) * 100)}%`}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border-subtle">
              <td className="p-3 text-xs font-semibold uppercase tracking-wide text-muted">
                Total
              </td>
              <td className="p-3 text-right font-semibold amount whitespace-nowrap">
                {formatMoney(totals.budgeted, currency, { code: false })}
              </td>
              <td className="p-3 text-right font-semibold amount whitespace-nowrap">
                {formatMoney(totals.spent, currency, { code: false })}
              </td>
              <td className="p-3 text-right font-semibold amount whitespace-nowrap">
                {formatMoney(totals.budgeted - totals.spent, currency, { code: false })}
              </td>
              <td className="p-3" />
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

function categoryHref(categoryId: string, period: string): string {
  return `/budget/${categoryId}?month=${period}`;
}

/**
 * Phone layout: five columns don't fit at 375px, so each category becomes a
 * stacked row — name and % on top, the meter full width, then spent-of-budget
 * and what's left underneath. Same colors and over-budget wording as the table.
 */
function MobileList({
  rows,
  totals,
  currency,
  period,
  isPast,
  editingId,
  draft,
  busy,
  onDraftChange,
  onStartEdit,
  onCancelEdit,
  onSubmitDraft,
  onReset,
}: {
  rows: BudgetActualRow[];
  totals: { budgeted: number; spent: number };
  currency: string;
  period: string;
  isPast: boolean;
  editingId: string | null;
  draft: string;
  busy: boolean;
  onDraftChange: (value: string) => void;
  onStartEdit: (row: BudgetActualRow) => void;
  onCancelEdit: () => void;
  onSubmitDraft: (categoryId: string) => void;
  onReset: (categoryId: string) => void;
}) {
  const money = (minor: number) => formatMoney(minor, currency, { code: false });
  const totalLeft = totals.budgeted - totals.spent;

  return (
    <div className="lg:hidden">
      <ul className="divide-y divide-border-subtle">
        {rows.map((row) => {
          const over = row.budgeted > 0 && row.spent > row.budgeted;
          const noBudget = row.budgeted === 0;
          const pct = noBudget ? 100 : Math.min(100, (row.spent / row.budgeted) * 100);
          const remaining = row.budgeted - row.spent;
          const editing = isPast && editingId === row.categoryId;
          return (
            <li key={row.categoryId} className="p-4 space-y-2">
              <Link
                href={categoryHref(row.categoryId, period)}
                className="block space-y-2 cursor-pointer transition-colors duration-150"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium truncate">{row.name}</span>
                  <span className="flex items-center gap-1 text-xs text-muted amount shrink-0">
                    {noBudget ? "no budget" : `${Math.round((row.spent / row.budgeted) * 100)}%`}
                    <ChevronRight size={14} aria-hidden />
                  </span>
                </div>
                <div className="h-2 rounded-full bg-surface-raised overflow-hidden">
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: over || noBudget ? CRITICAL_COLOR : LINE_COLOR,
                      opacity: noBudget ? 0.5 : 1,
                    }}
                  />
                </div>
                <div className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="text-muted">
                    <span className="amount text-foreground">{money(row.spent)}</span>
                    {!noBudget && (
                      <>
                        {" "}
                        of <span className="amount">{money(row.budgeted)}</span>
                      </>
                    )}
                    {row.overridden && (
                      <span className="ml-1.5 text-[10px] uppercase tracking-wide border border-border-subtle rounded px-1 py-0.5">
                        adj
                      </span>
                    )}
                  </span>
                  {!noBudget && (
                    <span className="amount shrink-0">
                      {over ? (
                        <span style={{ color: CRITICAL_COLOR }}>over by {money(-remaining)}</span>
                      ) : (
                        <>
                          {money(remaining)} <span className="text-muted">left</span>
                        </>
                      )}
                    </span>
                  )}
                </div>
              </Link>
              {isPast && (
                editing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onSubmitDraft(row.categoryId);
                    }}
                    className="flex items-center gap-1.5 pt-1"
                  >
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={draft}
                      onChange={(e) => onDraftChange(e.target.value)}
                      disabled={busy}
                      autoFocus
                      aria-label={`Budgeted amount for ${row.name} in ${period}`}
                      className="input amount flex-1 py-1! px-2! text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="btn-ghost p-1.5! text-accent"
                      aria-label="Save adjustment"
                    >
                      <Check size={14} aria-hidden />
                    </button>
                    {row.overridden && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onReset(row.categoryId)}
                        className="btn-ghost p-1.5! text-muted"
                        aria-label="Reset to saved budget"
                      >
                        <RotateCcw size={14} aria-hidden />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onCancelEdit}
                      className="btn-ghost p-1.5! text-muted"
                      aria-label="Cancel"
                    >
                      <X size={14} aria-hidden />
                    </button>
                  </form>
                ) : (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onStartEdit(row)}
                      className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground cursor-pointer transition-colors duration-150"
                    >
                      <Pencil size={12} aria-hidden /> Adjust budget
                    </button>
                  </div>
                )
              )}
            </li>
          );
        })}
      </ul>
      <div className="border-t border-border-subtle p-4 space-y-1 text-sm">
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">Total</span>
          <span className="amount font-semibold">
            {money(totals.spent)} <span className="text-muted font-normal">of</span>{" "}
            {money(totals.budgeted)}
          </span>
        </div>
        <div className="text-right text-xs amount">
          {totalLeft < 0 ? (
            <span style={{ color: CRITICAL_COLOR }}>over by {money(-totalLeft)}</span>
          ) : (
            <>
              {money(totalLeft)} <span className="text-muted">left</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
