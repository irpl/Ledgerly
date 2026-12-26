import { AXIS_TEXT_COLOR, GRID_COLOR, TOOLTIP_BG } from "@/lib/chart-colors";
import { formatMoney, majorToMinor } from "@/lib/money";

const compactMoney = new Intl.NumberFormat("en-JM", { notation: "compact", maximumFractionDigits: 1 });

const tick = { fill: AXIS_TEXT_COLOR, fontSize: 11 };

export const CHART = { margin: { top: 8, right: 8, left: 8, bottom: 0 } };
export const GRID = { stroke: GRID_COLOR, vertical: false };
export const X_AXIS = { tick, axisLine: { stroke: GRID_COLOR }, tickLine: false };
export const Y_AXIS = {
  tick,
  tickFormatter: (value: number) => compactMoney.format(value),
  axisLine: false,
  tickLine: false,
};

export const tooltip = (currency: string) => ({
  contentStyle: {
    background: TOOLTIP_BG,
    border: `1px solid ${GRID_COLOR}`,
    borderRadius: 8,
    color: "var(--foreground)",
    fontSize: 12,
  },
  formatter: (value: unknown) =>
    formatMoney(majorToMinor(Number(value ?? 0)), currency, { code: false }),
});
