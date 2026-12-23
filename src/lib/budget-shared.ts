// Client-safe budgeting types and the frequency-normalization rule (§5.4).

export const FREQUENCIES = [
  "weekly",
  "biweekly",
  "monthly",
  "bimonthly",
  "quarterly",
  "semiannual",
  "annual",
] as const;

export type FrequencyValue = (typeof FREQUENCIES)[number];

export const FREQUENCY_LABELS: Record<FrequencyValue, string> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  bimonthly: "Every 2 months",
  quarterly: "Quarterly",
  semiannual: "Twice a year",
  annual: "Annual",
};

export const OCCURRENCES_PER_YEAR: Record<FrequencyValue, number> = {
  weekly: 52,
  biweekly: 26,
  monthly: 12,
  bimonthly: 6,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
};

/** True 12-month calendar: annualize by frequency, divide by 12 (minor units in, minor units out). */
export function normalizedMonthly(amountMinor: number, frequency: FrequencyValue): number {
  return Math.round((amountMinor * OCCURRENCES_PER_YEAR[frequency]) / 12);
}

export const PAYMENT_METHODS = ["cash", "credit"] as const;
export type PaymentMethodValue = (typeof PAYMENT_METHODS)[number];

/** A change to a budget line that starts in a coming period. */
export type ScheduledChangeDTO = {
  budgetLineId: string;
  period: string; // "YYYY-MM"
  starts: string; // "YYYY-MM-DD"
  normalizedMonthly: number; // minor units
  active: boolean;
};

export type PeriodOption = { value: string; label: string };

export type BudgetLineDTO = {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  amount: number; // minor units
  frequency: FrequencyValue;
  paymentMethod: PaymentMethodValue;
  fundingAccountId: string;
  fundingAccountName: string;
  fundingAccountCurrency: string;
  normalizedMonthly: number; // minor units
  active: boolean;
  /** Loan this line's spending pays down, if any. */
  loanAccountId: string | null;
  loanAccountName: string | null;
  /** True when transactions from before the link was made count too. */
  loanCountsPast: boolean;
  /** How each payment is shared between accounts (minor units). Empty = all of it goes to the loan. */
  loanSplits: { accountId: string; accountName: string; amount: number }[];
  /** First due date ("YYYY-MM-DD"); later ones follow the frequency. null = not a bill. */
  dueDate: string | null;
  /** Text a payment's vendor or description must contain to tick the bill off. */
  billMatch: string | null;
};

export type IncomePlanDTO = {
  id: string;
  label: string;
  monthlyAmount: number; // minor units
};
