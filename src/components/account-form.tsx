"use client";

import { useRouter } from "next/navigation";
import type { AccountDTO, AccountTypeValue, LoanKindValue } from "@/lib/account-shared";
import {
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  LOAN_KINDS,
  LIABILITY_TYPES,
} from "@/lib/account-shared";
import { minorToMajor } from "@/lib/money";
import { DECIMAL, Field, SaveForm, SelectField, labelOptions } from "@/components/fields";
import { useForm } from "@/components/use-form";

const LOAN_KIND_LABELS: Record<LoanKindValue, string> = {
  mortgage: "Mortgage",
  auto: "Auto",
  bank: "Bank loan",
  personal: "Personal",
  other: "Other",
};

const isLiabilityType = (type: string) => LIABILITY_TYPES.includes(type as AccountTypeValue);

/** Saved figures as typed text; "" when there is none. */
const majorText = (minor?: number | null) => (minor == null ? "" : String(minorToMajor(minor)));
const dateText = (iso?: string | null) => iso?.slice(0, 10) ?? "";

/** A typed amount as a number, or null when left blank. */
const optional = (text: string) => (text ? parseFloat(text) : null);

export function AccountForm({ account }: { account?: AccountDTO }) {
  const router = useRouter();
  const loan = account?.loanDetails;
  const form = useForm(
    "",
    {
      name: account?.name ?? "",
      type: account?.type ?? "checking",
      currency: account?.currency ?? "JMD",
      icon: account?.icon ?? "",
      balance: account
        ? majorText(isLiabilityType(account.type) ? -account.openingBalance : account.openingBalance)
        : "",
      creditLimit: majorText(account?.creditLimit),
      cardBudget: majorText(account?.monthlyBudget),
      loanKind: loan?.loanKind ?? "bank",
      lender: loan?.lender ?? "",
      principal: majorText(loan?.originalPrincipal),
      rate: loan ? String(loan.interestRate) : "",
      term: loan ? String(loan.termMonths) : "",
      startDate: dateText(loan?.startDate),
      payment: majorText(loan?.monthlyPayment),
      budget: majorText(loan?.monthlyBudget),
      nextPayment: dateText(loan?.nextPaymentDate),
    },
    { to: "/accounts" }
  );
  const { values, set, bind, fail } = form;
  const { type } = values;
  const isLiability = isLiabilityType(type);
  // Once there are transactions, what is owed now is a different figure.
  const owedLabel = account ? "Opening amount owed" : "Amount owed";

  /** An existing account keeps its balance: owing 1,000 becomes a balance of -1,000. */
  function changeType(next: string) {
    const flips = account && values.balance && isLiabilityType(next) !== isLiability;
    set({
      type: next as AccountTypeValue,
      ...(flips && { balance: String(-parseFloat(values.balance)) }),
    });
  }

  function save() {
    const balance = parseFloat(values.balance || "0");
    if (Number.isNaN(balance)) return fail("Balance must be a number.");

    const body: Record<string, unknown> = {
      name: values.name,
      type,
      currency: values.currency,
      // Liabilities: what is owed is typed as a positive number and stored negative.
      // A new one is never in credit, so a minus sign there means owed too.
      openingBalance: isLiability ? -(account ? balance : Math.abs(balance)) : balance,
      icon: values.icon || null,
    };

    if (type === "credit_card") {
      body.creditLimit = parseFloat(values.creditLimit);
      if (!((body.creditLimit as number) > 0)) return fail("Credit limit must be a positive number.");
      body.monthlyBudget = optional(values.cardBudget);
    }

    if (type === "loan") {
      const originalPrincipal = parseFloat(values.principal);
      const termMonths = parseInt(values.term, 10);
      if (!(originalPrincipal >= 0)) return fail("Original principal must be a number.");
      if (!(termMonths > 0)) return fail("Term (months) must be a positive whole number.");
      if (!values.startDate) return fail("Start date is required for loans.");
      body.loanDetails = {
        loanKind: values.loanKind,
        originalPrincipal,
        interestRate: parseFloat(values.rate) || 0,
        termMonths,
        startDate: values.startDate,
        monthlyPayment: parseFloat(values.payment) || 0,
        monthlyBudget: optional(values.budget),
        lender: values.lender || null,
        nextPaymentDate: values.nextPayment || null,
      };
    }

    return form.save("/api/accounts", account?.id, body);
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label={account ? "Save changes" : "Create account"}
      onCancel={() => router.back()}
      button="px-5"
      className="space-y-4 max-w-lg"
    >
      <Field label="Name" required placeholder="e.g. NCB, Cash, JMMB USD" {...bind("name")} />

      <div className="grid grid-cols-2 gap-4">
        <SelectField
          label="Type"
          list={labelOptions(ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS)}
          {...bind("type")}
          onChange={(e) => changeType(e.target.value)}
        />
        <Field
          label="Currency"
          required
          maxLength={3}
          list="currency-options"
          {...bind("currency")}
          onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
          hint={
            <datalist id="currency-options">
              <option value="JMD" />
              <option value="USD" />
            </datalist>
          }
        />
        <Field
          label={isLiability ? owedLabel : "Opening balance"}
          placeholder="0.00"
          {...DECIMAL}
          {...bind("balance")}
          hint={
            isLiability && (
              <p className="text-xs text-muted mt-1">
                Enter what you owe as a positive number — it is stored as a negative balance.
              </p>
            )
          }
        />
        <Field label="Icon (emoji, optional)" placeholder="🏦" {...bind("icon")} />
      </div>

      {type === "credit_card" && (
        <div className="grid grid-cols-2 gap-4">
          <Field
            label="Credit limit"
            required
            min="0.01"
            placeholder="500000.00"
            {...DECIMAL}
            {...bind("creditLimit")}
          />
          <Field
            label="Monthly budget (optional)"
            min="0"
            placeholder="30000.00"
            {...DECIMAL}
            {...bind("cardBudget")}
          />
        </div>
      )}

      {type === "loan" && (
        <fieldset className="card space-y-4">
          <legend className="text-sm font-semibold px-1">Loan details</legend>
          <div className="grid grid-cols-2 gap-4">
            <SelectField
              label="Kind"
              list={labelOptions(LOAN_KINDS, LOAN_KIND_LABELS)}
              {...bind("loanKind")}
            />
            <Field label="Lender (optional)" {...bind("lender")} />
            <Field label="Original principal" required min="0" {...DECIMAL} {...bind("principal")} />
            <Field
              label="Interest rate %"
              min="0"
              max="100"
              {...DECIMAL}
              step="0.001"
              {...bind("rate")}
            />
            <Field
              label="Term (months)"
              type="number"
              min="1"
              max="1200"
              step="1"
              inputMode="numeric"
              required
              {...bind("term")}
            />
            <Field label="Start date" type="date" required {...bind("startDate")} />
            <Field label="Monthly payment" min="0" {...DECIMAL} {...bind("payment")} />
            <Field label="Monthly budget (optional)" min="0" {...DECIMAL} {...bind("budget")} />
            <Field
              label="Next payment date (optional)"
              type="date"
              {...bind("nextPayment")}
            />
          </div>
        </fieldset>
      )}
    </SaveForm>
  );
}
