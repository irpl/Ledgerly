"use client";

import Link from "next/link";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import { tooltip } from "@/components/charts/shared";
import { CATEGORICAL_SLOTS, OTHER_COLOR, SURFACE_COLOR } from "@/lib/chart-colors";
import { minorToMajor, formatMoney } from "@/lib/money";
import type { CategorySpend } from "@/lib/analytics";

const MAX_SLICES = 7; // ≤8 classes total incl. "Other"; never generate more hues

export function CategoryDonut({
  data,
  currency,
  linkQuery,
}: {
  data: CategorySpend[];
  currency: string;
  /** Transactions-page filter matching `data`; each category links to its transactions. */
  linkQuery: string;
}) {
  // Slots are assigned in a stable order (alphabetical by name), not by rank,
  // so a category keeps its hue as spend changes.
  const slices: { name: string; href?: string; spent: number; color: string }[] = data
    .slice(0, MAX_SLICES)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d, i) => ({
      name: d.name,
      href: `/transactions?${linkQuery}&category=${d.categoryId ?? "none"}${d.kind === "expense" ? "" : "&direction=out"}`,
      spent: d.spent,
      color: CATEGORICAL_SLOTS[i],
    }));
  const other = data.slice(MAX_SLICES).reduce((sum, d) => sum + d.spent, 0);
  if (other > 0) slices.push({ name: "Other", spent: other, color: OTHER_COLOR });
  const total = slices.reduce((sum, s) => sum + s.spent, 0);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="h-44 w-44 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart aria-label={`Spending by category (${currency})`}>
            <Pie
              data={slices.map((s) => ({ name: s.name, value: minorToMajor(s.spent) }))}
              dataKey="value"
              nameKey="name"
              // The chart around it already takes the keyboard's focus, and has a name.
              rootTabIndex={-1}
              innerRadius="62%"
              outerRadius="95%"
              paddingAngle={1}
              stroke={SURFACE_COLOR}
              strokeWidth={2}
            >
              {slices.map((s) => (
                <Cell key={s.href ?? "other"} fill={s.color} />
              ))}
            </Pie>
            <Tooltip {...tooltip(currency)} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      {/* Direct labels: the CVD-relief channel — every slice named with its value. */}
      <ul className="w-full space-y-1.5 text-sm">
        {slices.map((s) => (
          <li key={s.href ?? "other"} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 min-w-0">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: s.color }}
                aria-hidden
              />
              {s.href ? (
                <Link
                  href={s.href}
                  className="truncate cursor-pointer hover:text-secondary hover:underline transition-colors duration-150"
                >
                  {s.name}
                </Link>
              ) : (
                <span className="truncate">{s.name}</span>
              )}
            </span>
            <span className="amount text-muted shrink-0">
              {formatMoney(s.spent, currency)}
              <span className="ml-1.5 text-xs">
                {total > 0 && `${Math.round((s.spent / total) * 100)}%`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
