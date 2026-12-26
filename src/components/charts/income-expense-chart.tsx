"use client";

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { CHART, GRID, X_AXIS, Y_AXIS, tooltip } from "@/components/charts/shared";
import { INCOME_COLOR, EXPENSE_COLOR, AXIS_TEXT_COLOR } from "@/lib/chart-colors";
import { minorToMajor } from "@/lib/money";
import type { MonthlyIncomeExpense } from "@/lib/analytics";

const BAR = { radius: [4, 4, 0, 0] as [number, number, number, number], maxBarSize: 22 };

export function IncomeExpenseChart({ data, currency }: { data: MonthlyIncomeExpense[]; currency: string }) {
  const chartData = data.map((d) => ({
    month: d.month.slice(2), // "26-07"
    Income: minorToMajor(d.income),
    Expenses: minorToMajor(d.expense),
  }));

  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          barGap={2}
          aria-label={`Income vs expenses per month (${currency})`}
          {...CHART}
        >
          <CartesianGrid {...GRID} />
          <XAxis dataKey="month" {...X_AXIS} />
          <YAxis width={52} {...Y_AXIS} />
          <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} {...tooltip(currency)} />
          <Legend
            wrapperStyle={{ fontSize: 12 }}
            // Not in the bar's own colour, which is too dark to read as text.
            formatter={(name) => <span style={{ color: AXIS_TEXT_COLOR }}>{name}</span>}
            iconType="circle"
            iconSize={8}
          />
          <Bar dataKey="Income" fill={INCOME_COLOR} {...BAR} />
          <Bar dataKey="Expenses" fill={EXPENSE_COLOR} {...BAR} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
