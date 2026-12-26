"use client";

import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { CHART, GRID, X_AXIS, Y_AXIS, tooltip } from "@/components/charts/shared";
import { LINE_COLOR, GRID_COLOR } from "@/lib/chart-colors";
import { minorToMajor } from "@/lib/money";
import type { BalancePoint } from "@/lib/analytics";

export function RunningBalanceChart({ data, currency }: { data: BalancePoint[]; currency: string }) {
  const chartData = data.map((d) => ({
    date: d.date.slice(5), // "MM-DD"
    Balance: minorToMajor(d.balance),
  }));

  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={chartData}
          aria-label={`Running balance, last ${data.length} days (${currency})`}
          {...CHART}
        >
          <defs>
            <linearGradient id="balanceFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={LINE_COLOR} stopOpacity={0.25} />
              <stop offset="100%" stopColor={LINE_COLOR} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid {...GRID} />
          <XAxis dataKey="date" minTickGap={28} {...X_AXIS} />
          <YAxis width={56} domain={["auto", "auto"]} {...Y_AXIS} />
          <Tooltip cursor={{ stroke: GRID_COLOR }} {...tooltip(currency)} />
          <Area
            type="monotone"
            dataKey="Balance"
            stroke={LINE_COLOR}
            strokeWidth={2}
            fill="url(#balanceFill)"
            dot={false}
            activeDot={{ r: 4 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
