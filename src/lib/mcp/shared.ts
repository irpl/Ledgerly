// Server-only helpers shared by the MCP tools: unit conversion at the model
// boundary, and the shapes tools return.
//
// Convention: the database stores signed minor units (§ AGENTS.md), but every
// amount crossing the MCP boundary — in arguments and in results — is in
// **major units** (4512.35), the way a person would say it. Tool descriptions
// repeat this so the model never has to infer it. Sums are taken in minor
// units first, so a total never picks up floating-point dust.
import { minorToMajor } from "@/lib/money";
import {
  availableCredit,
  nextLoanPayment,
  payoffProgress,
  type AccountDTO,
} from "@/lib/account-shared";
import { localDate } from "@/lib/dates";
import { toTransactionDTO } from "@/lib/transactions";

/** Minor units → major units; null stays null. */
export const toMajor = (minor: bigint | number | null) =>
  minor === null ? null : minorToMajor(minor);

/** A per-currency map → a plain object with each value converted. */
export const byCurrency = <T, R>(map: Map<string, T>, convert: (value: T) => R) =>
  Object.fromEntries([...map].map(([currency, value]) => [currency, convert(value)]));

export function accountView(account: AccountDTO) {
  const { id, name, type, currency, archived, createdAt, loanDetails: loan } = account;
  return {
    id,
    name,
    type,
    currency,
    balance: toMajor(account.currentBalance),
    openingBalance: toMajor(account.openingBalance),
    creditLimit: toMajor(account.creditLimit),
    availableCredit: toMajor(availableCredit(account)),
    monthlyBudget: toMajor(account.monthlyBudget),
    archived,
    createdAt,
    loan: loan && {
      kind: loan.loanKind,
      originalPrincipal: toMajor(loan.originalPrincipal),
      interestRate: loan.interestRate,
      termMonths: loan.termMonths,
      startDate: loan.startDate.slice(0, 10),
      monthlyPayment: toMajor(loan.monthlyPayment),
      monthlyBudget: toMajor(loan.monthlyBudget),
      lender: loan.lender,
      nextPaymentDate: loan.nextPaymentDate && nextLoanPayment(loan.nextPaymentDate, localDate()),
      /** 0–1; 1 means paid off. */
      payoffProgress: payoffProgress(account),
    },
  };
}

/** `transferGroupId` is on both legs of a transfer; `loanSourceId` marks a payment mirrored onto a loan. */
export function transactionView(row: Parameters<typeof toTransactionDTO>[0]) {
  const { accountCurrency, categoryName, vendorName, ...dto } = toTransactionDTO(row);
  return {
    ...dto,
    currency: accountCurrency,
    /** Signed: money out is negative, money in is positive. */
    amount: toMajor(dto.amount),
    direction: dto.amount < 0 ? "out" : "in",
    category: categoryName,
    vendor: vendorName,
  };
}

export const emailView = (
  email: { id: string; fromAddress: string; subject: string; receivedAt: Date } | null
) =>
  email && {
    id: email.id,
    from: email.fromAddress,
    subject: email.subject,
    receivedAt: email.receivedAt.toISOString(),
  };
