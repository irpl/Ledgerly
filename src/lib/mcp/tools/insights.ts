// MCP tools: the read-only rollups behind the dashboards.
import { z } from "zod";
import { totalsByCurrency } from "@/lib/account-shared";
import { requireAccount, toAccountDTO } from "@/lib/accounts";
import { categorySpend, monthlyIncomeExpense, periodTotals, runningBalance } from "@/lib/analytics";
import { getLiabilityRows } from "@/lib/liabilities";
import { loadAccounts } from "@/lib/page-data";
import { PERIOD_PRESETS, resolvePeriod } from "@/lib/period";
import { defineTool } from "@/lib/mcp/types";
import { accountView, byCurrency, toMajor } from "@/lib/mcp/shared";

export const insightTools = [
  defineTool({
    name: "get_financial_overview",
    title: "Financial overview",
    description:
      "The dashboard in one call: net worth per currency, income and expense totals for the chosen period, " +
      "spending by category, and the month-by-month trend. Transfers between the user's own accounts are " +
      "excluded from every income/expense figure. Answers 'how am I doing' without paging through transactions.",
    readOnly: true,
    inputSchema: z.object({ period: z.enum(PERIOD_PRESETS).default("this-month") }),
    handler: async (args, { userId }) => {
      const { preset, start, end, chartMonths } = resolvePeriod(args.period);
      const [accounts, overTime, byCategory, totals] = await Promise.all([
        loadAccounts(userId),
        monthlyIncomeExpense(userId, chartMonths),
        categorySpend(userId, start, end),
        periodTotals(userId, start, end),
      ]);
      return {
        period: preset,
        start,
        end,
        netWorthByCurrency: byCurrency(totalsByCurrency(accounts), toMajor),
        periodTotalsByCurrency: byCurrency(totals, ({ income, expense }) => ({
          income: toMajor(income),
          expense: toMajor(expense),
          net: toMajor(income - expense),
        })),
        spendByCategory: byCurrency(byCategory, (spending) =>
          spending.map((r) => ({
            categoryId: r.categoryId,
            category: r.name,
            spent: toMajor(r.spent),
          }))
        ),
        monthlyTrend: byCurrency(overTime, (months) =>
          months.map((m) => ({
            month: m.month,
            income: toMajor(m.income),
            expense: toMajor(m.expense),
          }))
        ),
        accounts: accounts.map(({ id, name, type, currency, currentBalance }) => ({
          id,
          name,
          type,
          currency,
          balance: toMajor(currentBalance),
        })),
      };
    },
  }),
  defineTool({
    name: "get_liabilities",
    title: "Debts and credit cards",
    description:
      "Every credit card and loan with what is owed, available credit, loan terms and payoff progress, plus this " +
      "calendar month's activity against the planned monthly amount. For cards, activity means purchases less refunds; for " +
      "loans, payments received.",
    readOnly: true,
    inputSchema: z.object({}),
    handler: async (_args, { userId }) => {
      const rows = await getLiabilityRows(userId);
      const owing = rows.map((row) => row.account).filter((account) => account.currentBalance < 0);
      return {
        liabilities: rows.map(({ account, budget, spent, remaining }) => ({
          account: accountView(account),
          plannedMonthly: toMajor(budget),
          thisMonth: toMajor(spent),
          remaining: toMajor(remaining),
        })),
        totalOwedByCurrency: byCurrency(totalsByCurrency(owing), (total) => toMajor(-total)),
      };
    },
  }),
  defineTool({
    name: "get_balance_history",
    title: "Account balance history",
    description:
      "Day-by-day balance for one account, walked backwards from today's balance. Use it to see how a balance " +
      "moved over a stretch of time — whether a card is climbing, whether a loan is coming down.",
    readOnly: true,
    inputSchema: z.object({
      accountId: z.string(),
      days: z.number().int().min(2).max(365).default(30),
    }),
    handler: async ({ accountId, days }, { userId }) => {
      const account = await requireAccount(userId, accountId);
      const points = await runningBalance(accountId, days);
      return {
        account: accountView(toAccountDTO(account)),
        days,
        history: points.map(({ date, balance }) => ({ date, balance: toMajor(balance) })),
      };
    },
  }),
];
