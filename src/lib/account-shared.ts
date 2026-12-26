// Client-safe account constants, types, and pure helpers.
// No Prisma imports here — this module is bundled into client components.

import type { toAccountDTO } from "@/lib/accounts";
import { dayFromISO, isoFromDay, nextScheduled } from "@/lib/bills-shared";

export const ACCOUNT_TYPES = [
  "checking",
  "savings",
  "cash",
  "credit_card",
  "loan",
  "investment",
  "pension",
  "ewallet",
  "other",
] as const;

export type AccountTypeValue = (typeof ACCOUNT_TYPES)[number];

export const ACCOUNT_TYPE_LABELS: Record<AccountTypeValue, string> = {
  checking: "Checking",
  savings: "Savings",
  cash: "Cash",
  credit_card: "Credit card",
  loan: "Loan",
  investment: "Investment",
  pension: "Pension",
  ewallet: "E-wallet",
  other: "Other",
};

export const LOAN_KINDS = ["mortgage", "auto", "bank", "personal", "other"] as const;
export type LoanKindValue = (typeof LOAN_KINDS)[number];

export const LIABILITY_TYPES: AccountTypeValue[] = ["credit_card", "loan"];

/** Amounts are in minor units; a debt is negative. */
export type AccountDTO = ReturnType<typeof toAccountDTO>;

/** Net worth per currency over non-archived accounts (liabilities already negative). */
export function totalsByCurrency(accounts: AccountDTO[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const a of accounts) {
    if (a.archived) continue;
    totals.set(a.currency, (totals.get(a.currency) ?? 0) + a.currentBalance);
  }
  return totals;
}

/** Available credit = creditLimit + currentBalance (balance negative when owed). */
export function availableCredit(account: AccountDTO): number | null {
  if (account.type !== "credit_card" || account.creditLimit === null) return null;
  return account.creditLimit + account.currentBalance;
}

/** How much of a card's limit is in use, in percent; none of it when it was overpaid. */
export function creditUsed({ creditLimit, currentBalance }: AccountDTO): number {
  return creditLimit ? (Math.max(0, -currentBalance) / creditLimit) * 100 : 0;
}

/** The accounts a form offers: open ones, and an archived one only where it is already used. */
export function offeredAccounts(accounts: AccountDTO[], used?: string | null) {
  return accounts.filter((a) => !a.archived || a.id === used);
}

/** Payoff progress = 1 − (remaining ÷ originalPrincipal), clamped to [0, 1]. */
export function payoffProgress(account: AccountDTO): number | null {
  if (account.type !== "loan" || !account.loanDetails) return null;
  const { originalPrincipal } = account.loanDetails;
  if (originalPrincipal <= 0) return null;
  const remaining = Math.abs(Math.min(account.currentBalance, 0));
  return Math.min(1, Math.max(0, 1 - remaining / originalPrincipal));
}

/**
 * The loan's next monthly payment on or after `today` ("YYYY-MM-DD"). The date
 * on file is typed in once, so left alone it would soon be in the past.
 */
export function nextLoanPayment(nextPaymentDate: string, today: string): string {
  const first = dayFromISO(nextPaymentDate.slice(0, 10));
  return isoFromDay(nextScheduled(first, "monthly", dayFromISO(today)));
}
