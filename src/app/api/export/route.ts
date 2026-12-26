import { userRoute } from "@/lib/api";
import { csvEscape } from "@/lib/csv";
import { localDate } from "@/lib/dates";
import { PARSER_RULE_ORDER } from "@/lib/email-parser";
import { AppError } from "@/lib/errors";
import { minorToMajor } from "@/lib/money";
import { prisma } from "@/lib/prisma";

/** Every BigInt in the database is money in minor units. */
function cell(value: unknown): string {
  if (typeof value === "bigint") return minorToMajor(value).toFixed(2);
  return csvEscape(value instanceof Date ? value.toISOString() : value);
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
      startDate: loan.startDate.toISOString().slice(0, 10),
      nextPaymentDate: loan.nextPaymentDate?.toISOString().slice(0, 10),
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
      include: { defaultCategory: true },
      orderBy: { name: "asc" },
    });
    const rows = vendors.map((v) => ({ ...v, defaultCategory: v.defaultCategory?.name }));
    return toCsv(rows, ["id", "name", "defaultCategory", "usageCount", "lastUsedAt"]);
  },
  "budget-lines": async (userId) => {
    const lines = await prisma.budgetLine.findMany({
      where: { userId },
      include: { category: true, fundingAccount: true },
      orderBy: { name: "asc" },
    });
    const rows = lines.map((line) => ({
      ...line,
      category: line.category.name,
      fundingAccount: line.fundingAccount.name,
      currency: line.fundingAccount.currency,
    }));
    return toCsv(rows, [
      "id", "name", "category", "amount", "frequency", "paymentMethod",
      "fundingAccount", "currency", "normalizedMonthly", "active",
    ]);
  },
  "income-plan": async (userId) =>
    toCsv(await prisma.incomePlan.findMany({ where: { userId }, orderBy: { label: "asc" } }), [
      "id", "label", "monthlyAmount",
    ]),
  "budget-actuals": async (userId) => {
    const actuals = await prisma.budgetPeriodActual.findMany({
      where: {
        category: { userId },
        OR: [{ budgeted: { gt: 0n } }, { spent: { gt: 0n } }],
      },
      include: { category: true },
      orderBy: [{ periodLabel: "asc" }, { categoryId: "asc" }],
    });
    const rows = actuals.map((actual) => ({ ...actual, category: actual.category.name }));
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
  return new Response(await EXPORTERS[entity](userId), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${entity}-${localDate()}.csv"`,
    },
  });
});
