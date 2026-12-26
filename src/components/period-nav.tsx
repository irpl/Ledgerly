import Link from "next/link";
import { formatBudgetPeriod, shiftBudgetPeriod } from "@/lib/period";

const STEP = "btn-ghost px-2.5! py-1!";

/** Step between budget periods, up to the last one that can be planned. */
export function PeriodNav({
  period,
  href,
}: {
  period: { label: string; start: Date; end: Date; startDay: number; last: string };
  href: (label: string) => string;
}) {
  const next = { className: STEP, "aria-label": "Next period", children: "›" };
  return (
    <div className="flex items-center gap-2 text-sm">
      <Link
        href={href(shiftBudgetPeriod(period.label, -1))}
        className={STEP}
        aria-label="Previous period"
      >
        ‹
      </Link>
      <span className="text-center">
        <span className="font-medium amount block">{period.label}</span>
        {period.startDay !== 1 && (
          <span className="text-xs text-muted block">{formatBudgetPeriod(period)}</span>
        )}
      </span>
      {period.label < period.last ? (
        <Link href={href(shiftBudgetPeriod(period.label, 1))} {...next} />
      ) : (
        <button type="button" disabled {...next} className={`${STEP} disabled:opacity-40`} />
      )}
    </div>
  );
}
