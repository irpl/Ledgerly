"use client";

import { useState } from "react";
import type { IncomePlanDTO } from "@/lib/budget-shared";
import { formatMoney, minorToMajor } from "@/lib/money";
import { AddSection } from "@/components/add-section";
import { AMOUNT, Field, SaveForm } from "@/components/fields";
import { RowActions, Table } from "@/components/ui";
import { closeForm, useForm, useSend } from "@/components/use-form";

/** Add planned income, or edit `item`. */
function IncomeForm({ item, onClose }: { item?: IncomePlanDTO; onClose: () => void }) {
  const form = useForm(item?.id ?? "income", {
    label: item?.label ?? "",
    amount: item ? String(minorToMajor(item.monthlyAmount)) : "",
  });

  async function save() {
    const body = { label: form.values.label, monthlyAmount: parseFloat(form.values.amount) };
    if (await form.save("/api/income-plan", item?.id, body)) onClose();
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label={item ? "Save" : "Add"}
      busyLabel={item ? "Save" : "Add"}
      onCancel={onClose}
      className="flex flex-wrap items-end gap-2"
      errorClass="order-last w-full text-sm"
    >
      <Field
        label="Label"
        box="flex-1 min-w-40"
        required
        autoFocus
        placeholder="e.g. Salary"
        {...form.bind("label")}
      />
      <Field label="Monthly" box="w-40" required min="0" {...AMOUNT} {...form.bind("amount")} />
    </SaveForm>
  );
}

function IncomeRow({ item, amount }: { item: IncomePlanDTO; amount: string }) {
  const [editing, setEditing] = useState(false);
  const { busy, confirmDelete } = useSend({ alert: true });

  if (editing) {
    return (
      <tr>
        <td colSpan={3} className="p-3">
          <IncomeForm item={item} onClose={() => closeForm(item.id, () => setEditing(false))} />
        </td>
      </tr>
    );
  }

  return (
    <tr className="hover:bg-surface-raised transition-colors duration-150">
      <td className="p-3 font-medium">{item.label}</td>
      <td className="num-cell font-semibold amount-positive">{amount}</td>
      <td className="p-3">
        <div className="flex items-center justify-end gap-2">
          <RowActions
            id={item.id}
            name={item.label}
            busy={busy}
            onEdit={() => setEditing(true)}
            onDelete={() =>
              confirmDelete(`/api/income-plan/${item.id}`, `Delete income "${item.label}"?`)
            }
          />
        </div>
      </td>
    </tr>
  );
}

export function IncomePlan({ items, currency }: { items: IncomePlanDTO[]; currency: string }) {
  const money = (minor: number) => formatMoney(minor, currency, { code: false });

  return (
    <AddSection
      title="Planned income"
      add="Income"
      form={(close) => <IncomeForm onClose={close} />}
    >
      {items.length === 0 ? (
        <p className="text-muted text-sm">
          No planned income yet — add salary and other regular income.
        </p>
      ) : (
        <Table
          columns={[["Source"], [`Per month (${currency})`, "text-right whitespace-nowrap"], [""]]}
          foot={
            <>
              <td className="p-3 text-xs font-semibold uppercase tracking-wide text-muted">
                Total income / mo
              </td>
              <td className="num-cell font-semibold amount-positive">
                {money(items.reduce((sum, i) => sum + i.monthlyAmount, 0))}
              </td>
              <td className="p-3" />
            </>
          }
        >
          {items.map((item) => (
            <IncomeRow key={item.id} item={item} amount={money(item.monthlyAmount)} />
          ))}
        </Table>
      )}
    </AddSection>
  );
}
