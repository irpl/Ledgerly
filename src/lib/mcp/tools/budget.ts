// MCP tools: budget lines, bills, the income plan, and budget-vs-actual.
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { budgetVsActual } from "@/lib/analytics";
import { getBills } from "@/lib/bills";
import {
  BUDGET_LINE_INCLUDE,
  createBudgetLine,
  createIncomeEntry,
  deleteBudgetLine,
  deleteIncomeEntry,
  listIncomePlan,
  toBudgetLineDTO,
  updateBudgetLine,
  updateIncomeEntry,
} from "@/lib/budget";
import type { IncomePlanDTO } from "@/lib/budget-shared";
import { localDate } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { formatBudgetPeriod, parseBudgetPeriodLabel, resolveBudgetPeriod } from "@/lib/period";
import { REPORTING_CURRENCY } from "@/lib/reporting-currency";
import { budgetLineInput, incomePlanInput } from "@/lib/validation";
import { defineTool } from "@/lib/mcp/types";
import { byCurrency, toMajor } from "@/lib/mcp/shared";

const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);

function budgetLineView(line: Parameters<typeof toBudgetLineDTO>[0]) {
  const {
    categoryName,
    fundingAccountName,
    fundingAccountCurrency,
    normalizedMonthly,
    loanAccountName,
    ...dto
  } = toBudgetLineDTO(line);
  return {
    ...dto,
    amount: toMajor(dto.amount),
    category: categoryName,
    fundingAccount: fundingAccountName,
    currency: fundingAccountCurrency,
    /** amount × occurrences per year ÷ 12 — what the line really costs each month. */
    monthlyEquivalent: toMajor(normalizedMonthly),
    loanAccount: loanAccountName,
    /** How each payment is shared between accounts; set in the app. */
    loanSplits: dto.loanSplits.map((split) => ({ ...split, amount: toMajor(split.amount) })),
  };
}

const incomeView = (entry: IncomePlanDTO) => ({
  ...entry,
  monthlyAmount: toMajor(entry.monthlyAmount),
});

const lineArgs = budgetLineInput
  .omit({ countPast: true, loanSplits: true, effectivePeriod: true })
  .extend({ countPastTransactions: budgetLineInput.shape.countPast });

export const budgetTools = [
  defineTool({
    name: "list_budget_lines",
    title: "List budget lines",
    description:
      "The planned-spending lines with their monthly equivalent (any frequency is annualized then divided by 12), " +
      "plus totals per currency split into cash and credit, planned income, and the resulting monthly surplus " +
      `or deficit (reported in ${REPORTING_CURRENCY}). This is the plan — get_budget_vs_actual compares it to ` +
      "what actually happened.",
    readOnly: true,
    inputSchema: z.object({
      includeInactive: z.boolean().default(false).describe("Include paused budget lines."),
    }),
    handler: async ({ includeInactive }, { userId }) => {
      const [lines, income] = await Promise.all([
        prisma.budgetLine.findMany({
          where: { userId, ...(includeInactive ? {} : { active: true }) },
          include: BUDGET_LINE_INCLUDE,
          orderBy: [{ active: "desc" }, { name: "asc" }],
        }),
        listIncomePlan(userId),
      ]);
      const active = lines.map(toBudgetLineDTO).filter((line) => line.active);
      const planned = Map.groupBy(active, (line) => line.fundingAccountCurrency);
      const monthly = (group: typeof active) => sum(group.map((line) => line.normalizedMonthly));
      const plannedIncome = sum(income.map((entry) => entry.monthlyAmount));
      return {
        budgetLines: lines.map(budgetLineView),
        plannedMonthlyByCurrency: byCurrency(planned, (group) => ({
          total: toMajor(monthly(group)),
          cash: toMajor(monthly(group.filter((line) => line.paymentMethod === "cash"))),
          credit: toMajor(monthly(group.filter((line) => line.paymentMethod === "credit"))),
        })),
        plannedMonthlyIncome: toMajor(plannedIncome),
        /** Planned income − planned expenses, in the reporting currency. */
        monthlySurplus: toMajor(plannedIncome - monthly(planned.get(REPORTING_CURRENCY) ?? [])),
        reportingCurrency: REPORTING_CURRENCY,
      };
    },
  }),
  defineTool({
    name: "create_budget_line",
    title: "Create budget line",
    description:
      "Add a planned expense. `amount` is the amount per occurrence and `frequency` how often it recurs — a " +
      "20,000 quarterly bill becomes a 6,666.67 monthly equivalent automatically. `fundingAccountId` is the " +
      "account or card it is paid from, and `paymentMethod` records whether it comes out of cash or goes on credit.",
    inputSchema: lineArgs,
    handler: async ({ countPastTransactions: countPast, ...data }, { userId }) => ({
      budgetLine: budgetLineView(await createBudgetLine(userId, { ...data, countPast })),
    }),
  }),
  defineTool({
    name: "update_budget_line",
    title: "Update budget line",
    description:
      "Change a budget line from the current budget period onward — earlier periods keep their saved allocations. " +
      "Editing the amount or frequency recomputes the monthly equivalent. Set `active` to false to pause a line — " +
      "it keeps its history but stops counting toward the current plan.",
    inputSchema: lineArgs.partial().extend({ budgetLineId: z.string() }),
    handler: async ({ budgetLineId, countPastTransactions: countPast, ...data }, { userId }) => ({
      budgetLine: budgetLineView(
        await updateBudgetLine(userId, budgetLineId, { ...data, countPast })
      ),
    }),
  }),
  defineTool({
    name: "delete_budget_line",
    title: "Delete budget line",
    description:
      "Remove a budget line from the current period onward. Transactions and earlier periods' saved budgets are " +
      "untouched. To keep the line for later, update it with active=false instead.",
    destructive: true,
    inputSchema: z.object({ budgetLineId: z.string() }),
    handler: async ({ budgetLineId }, { userId }) => ({
      deleted: true,
      name: (await deleteBudgetLine(userId, budgetLineId)).name,
    }),
  }),
  defineTool({
    name: "list_bills",
    title: "List bills and what is due",
    description:
      "Budget lines with a due date, and whether each is paid. A due date counts as paid when a confirmed " +
      "payment's vendor or description contains the line's billMatch text (oldest payment settles the oldest " +
      "open due date), or when the user ticked it off by hand. `due` lists the unpaid dates that are overdue " +
      "or fall within the next few days — what the dashboard reminds the user about.",
    readOnly: true,
    inputSchema: z.object({}),
    handler: async (_args, { userId }) => {
      const bills = await getBills(userId, localDate());
      return {
        // The whole paid history is for the dashboard's calendar; lastPaid is enough here.
        bills: bills.map((bill) => ({ ...bill, paid: undefined, amount: toMajor(bill.amount) })),
        /** Bills with at least one date overdue or due within the next few days. */
        needingAttention: bills.filter((bill) => bill.dueCount > 0).length,
      };
    },
  }),
  defineTool({
    name: "get_income_plan",
    title: "Get the income plan",
    description:
      "Planned monthly income entries (salary, rent received, …) and their total. This is the plan the budget " +
      'surplus is measured against, not actual income — for that, use list_transactions with direction "in".',
    readOnly: true,
    inputSchema: z.object({}),
    handler: async (_args, { userId }) => {
      const entries = await listIncomePlan(userId);
      return {
        entries: entries.map(incomeView),
        totalMonthly: toMajor(sum(entries.map((entry) => entry.monthlyAmount))),
        reportingCurrency: REPORTING_CURRENCY,
      };
    },
  }),
  defineTool({
    name: "add_income_plan_entry",
    title: "Add planned income",
    description:
      `Add a planned monthly income line, in ${REPORTING_CURRENCY}. Use the monthly figure: a fortnightly pay ` +
      "packet is the amount × 26 ÷ 12.",
    inputSchema: incomePlanInput,
    handler: async (args, { userId }) => ({
      entry: incomeView(await createIncomeEntry(userId, args)),
    }),
  }),
  defineTool({
    name: "update_income_plan_entry",
    title: "Update planned income",
    description: "Rename a planned income line or change its monthly amount.",
    inputSchema: incomePlanInput.partial().extend({ entryId: z.string() }),
    handler: async ({ entryId, ...data }, { userId }) => ({
      entry: incomeView(await updateIncomeEntry(userId, entryId, data)),
    }),
  }),
  defineTool({
    name: "delete_income_plan_entry",
    title: "Delete planned income",
    description: "Remove a planned income line. The budget surplus is recalculated without it.",
    destructive: true,
    inputSchema: z.object({ entryId: z.string() }),
    handler: async ({ entryId }, { userId }) => ({
      deleted: true,
      label: (await deleteIncomeEntry(userId, entryId)).label,
    }),
  }),
  defineTool({
    name: "get_budget_vs_actual",
    title: "Budget vs actual",
    description:
      "Planned versus actual spending per category for one budget period. Past periods keep the budget allocations " +
      "that were active in that period (later edits to budget lines only apply from the current period onward). " +
      "Periods follow the user's own anchor day (Settings → Budget period), so they are not always calendar months " +
      "— the returned range says exactly what was measured. Only confirmed, non-transfer expenses count as actual, less any " +
      "refunds in the same category.",
    // Asking also saves the period's BudgetPeriodActual snapshot, as opening
    // /budget does. That is derived data, so the tool still counts as read-only.
    readOnly: true,
    inputSchema: z.object({
      period: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .optional()
        .describe('Period label "YYYY-MM" (the month the period starts in). Defaults to the current one.'),
      currency: z
        .string()
        .regex(/^[A-Za-z]{3}$/)
        .transform((c) => c.toUpperCase())
        .default(REPORTING_CURRENCY)
        .describe(
          `Compare spending from accounts in this currency. Defaults to ${REPORTING_CURRENCY}; currencies are never mixed.`
        ),
    }),
    handler: async ({ period: label, currency }, { userId }) => {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      const current = resolveBudgetPeriod(user.budgetStartDay);
      const period = label ? parseBudgetPeriodLabel(label, user.budgetStartDay) : current;
      if (!period) throw new AppError('`period` must look like "2026-09".');

      const rows = await budgetVsActual(userId, period.label, period.start, period.end, currency);
      const figures = (budgeted: number, spent: number) => ({
        budgeted: toMajor(budgeted),
        spent: toMajor(spent),
        remaining: toMajor(budgeted - spent),
      });
      return {
        period: period.label,
        isHistorical: period.label < current.label,
        range: formatBudgetPeriod(period),
        start: period.start,
        end: period.end,
        rows: rows.map((r) => ({
          categoryId: r.categoryId,
          category: r.name,
          ...figures(r.budgeted, r.spent),
          overridden: r.overridden,
        })),
        totals: figures(sum(rows.map((r) => r.budgeted)), sum(rows.map((r) => r.spent))),
        /** The currency of every figure above. */
        currency,
        reportingCurrency: REPORTING_CURRENCY,
      };
    },
  }),
];
