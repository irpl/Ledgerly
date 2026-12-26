"use client";

import { SaveForm, SelectField } from "@/components/fields";
import { useForm } from "@/components/use-form";

function ordinal(day: number): string {
  const teen = day >= 11 && day <= 13;
  return `${day}${(!teen && ["th", "st", "nd", "rd"][day % 10]) || "th"}`;
}

/** `periods` is today's period for each start day, 1 first, as text from the server. */
export function BudgetPeriodForm({ startDay, periods }: { startDay: number; periods: string[] }) {
  const form = useForm("budget", { "start-day": String(startDay) });
  const day = Number(form.values["start-day"]);
  const save = () =>
    form.run("/api/me", "PATCH", { budgetStartDay: day }, "Could not save budget period.");

  return (
    <SaveForm
      form={form}
      save={save}
      label="Save budget period"
      saved="Saved."
      className="card max-w-lg space-y-4"
    >
      <SelectField
        label="Period starts on day"
        list={periods.map((_, i) => [
          String(i + 1),
          ordinal(i + 1) + (i === 0 ? " (calendar month)" : ""),
        ])}
        {...form.bind("start-day")}
        hint={
          <>
            <p className="mt-2 text-xs text-muted">
              Current period: <span className="amount text-secondary">{periods[day - 1]}</span>
            </p>
            {day > 28 && (
              <p className="mt-1 text-xs text-muted">
                Months without a {ordinal(day)} start on their last day instead.
              </p>
            )}
          </>
        }
      />
    </SaveForm>
  );
}
