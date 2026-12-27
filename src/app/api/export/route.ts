import { budgetVsActualHistory } from "@/lib/analytics";
import { nextLoanPayment } from "@/lib/account-shared";
import { userRoute } from "@/lib/api";
import { dateColumnToISO } from "@/lib/bills-shared";
import { BUDGET_LINE_INCLUDE } from "@/lib/budget";
import { csvEscape } from "@/lib/csv";
import { localDate, localISO } from "@/lib/dates";
import { PARSER_RULE_ORDER } from "@/lib/email-parser";
import { AppError } from "@/lib/errors";
import { minorToMajor } from "@/lib/money";
import { prisma } from "@/lib/prisma";

/** Every BigInt in the database is money in minor units. */
function cell(value: unknown): string {
  if (typeof value === "bigint") return minorToMajor(value).toFixed(2);
  return csvEscape(value instanceof Date ? localISO(value) : value);
}

/** Rows → CSV with these columns, named after the rows' fields. */
function toCsv<T>(rows: T[], columns: (keyof T & string)[]): string {
  const lines = rows.map((row) => columns.map((column) => cell(row[column])).join(","));
  return [columns.join(","), ...lines, ""].join("\r\n");
}

const EXPORTERS: Record<string, (userId: string) => Promise<string>> = {
  accounts: async (userId) =>
    toCsv(await prisma.account.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }), [
      "id", "name", "type", "currency", "openingBalance", "currentBalance",
      "creditLimit", "monthlyBudget", "archived", "createdAt",
    ]),
  loans: async (userId) => {
    const loans = await prisma.loanDetails.findMany({
      where: { account: { userId } },
      include: { account: true },
    });
    const rows = loans.map((loan) => ({
      ...loan,
      accountName: loan.account.name,
      startDate: dateColumnToISO(loan.startDate),
      nextPaymentDate:
        loan.nextPaymentDate && nextLoanPayment(dateColumnToISO(loan.nextPaymentDate), localDate()),
    }));
    return toCsv(rows, [
      "accountId", "accountName", "loanKind", "originalPrincipal", "interestRate",
      "termMonths", "startDate", "monthlyPayment", "monthlyBudget", "lender", "nextPaymentDate",
    ]);
  },
  transactions: async (userId) => {
    const transactions = await prisma.transaction.findMany({
      where: { account: { userId } },
      include: { account: true, category: true, vendor: true },
      orderBy: { occurredAt: "asc" },
    });
    const rows = transactions.map((t) => ({
      ...t,
      account: t.account.name,
      currency: t.account.currency,
      category: t.category?.name,
      vendor: t.vendor?.name,
    }));
    return toCsv(rows, [
      "id", "occurredAt", "account", "currency", "amount", "category", "vendor",
      "description", "notes", "source", "status", "transferGroupId",
    ]);
  },
  categories: async (userId) =>
    toCsv(
      await prisma.category.findMany({
        where: { userId },
        orderBy: [{ kind: "asc" }, { name: "asc" }],
      }),
      ["id", "name", "kind", "parentId", "color", "icon", "isDefault"]
    ),
  vendors: async (userId) => {
    const vendors = await prisma.vendor.findMany({
      where: { userId },
      include: { defaultCategory: true, _count: { select: { transactions: true } } },
      orderBy: { name: "asc" },
    });
    const rows = vendors.map((v) => ({
      ...v,
      defaultCategory: v.defaultCategory?.name,
      usageCount: v._count.transactions,
    }));
    return toCsv(rows, ["id", "name", "defaultCategory", "usageCount", "lastUsedAt"]);
  },
  "budget-lines": async (userId) => {
    const lines = await prisma.budgetLine.findMany({
      where: { userId },
      include: BUDGET_LINE_INCLUDE,
      orderBy: { name: "asc" },
    });
    const rows = lines.map((line) => ({
      ...line,
      category: line.category.name,
      fundingAccount: line.fundingAccount.name,
      currency: line.fundingAccount.currency,
      dueDate: line.dueDate && dateColumnToISO(line.dueDate),
      loanAccount: line.loanAccount?.name,
      loanSplits: line.loanSplits
        .map(({ account, amount }) => `${account.name}: ${minorToMajor(amount).toFixed(2)}`)
        .join("; "),
    }));
    return toCsv(rows, [
      "id", "name", "category", "amount", "frequency", "paymentMethod",
      "fundingAccount", "currency", "normalizedMonthly", "active",
      "dueDate", "billMatch", "loanAccount", "loanSplits",
    ]);
  },
  "income-plan": async (userId) =>
    toCsv(await prisma.incomePlan.findMany({ where: { userId }, orderBy: { label: "asc" } }), [
      "id", "label", "monthlyAmount",
    ]),
  "budget-actuals": async (userId) => {
    const rows = (await budgetVsActualHistory(userId)).map((row) => ({
      ...row,
      category: row.name,
      budgeted: BigInt(row.budgeted),
      spent: BigInt(row.spent),
    }));
    return toCsv(rows, ["periodLabel", "category", "budgeted", "spent"]);
  },
  "parser-rules": async (userId) => {
    const rules = await prisma.parserRule.findMany({
      where: { userId },
      include: { account: true },
      orderBy: PARSER_RULE_ORDER,
    });
    const rows = rules.map((rule) => ({ ...rule, account: rule.account.name }));
    return toCsv(rows, [
      "id", "name", "priority", "senderMatch", "subjectPattern", "bodyPattern",
      "account", "defaultDirection",
    ]);
  },
  "raw-emails": async (userId) =>
    toCsv(await prisma.rawEmail.findMany({ where: { userId }, orderBy: { receivedAt: "asc" } }), [
      "id", "fromAddress", "subject", "receivedAt", "parseStatus", "createdTransactionId", "body",
    ]),
};

export const GET = userRoute(async ({ userId, req }) => {
  const entity = req.nextUrl.searchParams.get("entity") ?? "";
  if (!Object.hasOwn(EXPORTERS, entity)) {
    throw new AppError(`Unknown entity. One of: ${Object.keys(EXPORTERS).join(", ")}`);
  }
  // Excel reads a CSV as UTF-8 only when it starts with a byte order mark.
  return new Response("\uFEFF" + (await EXPORTERS[entity](userId)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${entity}-${localDate()}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
});
