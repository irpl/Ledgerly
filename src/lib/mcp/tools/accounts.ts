// MCP tools: accounts (the money containers — checking, cards, loans, …).
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { LOAN_KINDS, totalsByCurrency } from "@/lib/account-shared";
import {
  createAccount,
  requireAccount,
  toAccountDTO,
  updateAccount,
} from "@/lib/accounts";
import { loadAccounts } from "@/lib/page-data";
import { accountInput, accountPatch, loanDetailsInput } from "@/lib/validation";
import { defineTool } from "@/lib/mcp/types";
import { accountView, byCurrency, toMajor } from "@/lib/mcp/shared";

const loan = loanDetailsInput
  .omit({ loanKind: true })
  .extend({ kind: z.enum(LOAN_KINDS) })
  .transform(({ kind, ...terms }) => ({ ...terms, loanKind: kind }))
  .optional()
  .describe('Loan terms; only meaningful when the type is "loan".');

export const accountTools = [
  defineTool({
    name: "list_accounts",
    title: "List accounts",
    description:
      "List the user's accounts with balances, credit limits and loan details, plus net worth per currency. " +
      "Balances are signed major units: a credit card or loan the user owes on is negative. " +
      "Start here to discover account ids for the other tools.",
    readOnly: true,
    inputSchema: z.object({
      includeArchived: z
        .boolean()
        .default(false)
        .describe("Include archived (closed) accounts. They are excluded from net worth."),
    }),
    handler: async (args, { userId }) => {
      const accounts = await loadAccounts(userId, args.includeArchived ? {} : undefined);
      return {
        accounts: accounts.map(accountView),
        netWorthByCurrency: byCurrency(totalsByCurrency(accounts), toMajor),
      };
    },
  }),
  defineTool({
    name: "get_account",
    title: "Get account",
    description:
      "Full detail for one account: balance, credit limit and available credit, loan terms and payoff progress, " +
      "and how many transactions it holds.",
    readOnly: true,
    inputSchema: z.object({ accountId: z.string() }),
    handler: async ({ accountId }, { userId }) => {
      const account = await requireAccount(userId, accountId);
      const { _count, _max } = await prisma.transaction.aggregate({
        where: { accountId },
        _count: true,
        _max: { occurredAt: true },
      });
      return {
        account: accountView(toAccountDTO(account)),
        transactionCount: _count,
        lastTransactionAt: _max.occurredAt,
      };
    },
  }),
  defineTool({
    name: "create_account",
    title: "Create account",
    description:
      "Create an account. `openingBalance` is the balance before any tracked transaction — negative for money owed " +
      '(a card with a 25,000 balance owed opens at -25000). Pass `loan` only for type "loan"; ' +
      '`creditLimit` and `monthlyBudget` apply only to type "credit_card".',
    inputSchema: accountInput.omit({ loanDetails: true }).extend({
      currency: accountInput.shape.currency.prefault("JMD"),
      openingBalance: accountInput.shape.openingBalance.prefault(0),
      loan,
    }),
    handler: async ({ loan, ...data }, { userId }) => {
      const account = await createAccount(userId, { ...data, loanDetails: loan });
      return { account: accountView(toAccountDTO(account)) };
    },
  }),
  defineTool({
    name: "update_account",
    title: "Update account",
    description:
      "Change an account's details. Only the fields you pass change. Changing `openingBalance` re-derives the " +
      "current balance from the account's transactions — use it to correct a wrong starting figure, not to record " +
      "spending (create a transaction for that). Changing `type` away from loan or credit_card drops the details " +
      "that no longer apply.",
    inputSchema: accountPatch
      .omit({ loanDetails: true, archived: true })
      .extend({ accountId: z.string(), loan }),
    handler: async ({ accountId, loan, ...data }, { userId }) => {
      const account = await updateAccount(userId, accountId, { ...data, loanDetails: loan });
      return { account: accountView(toAccountDTO(account)) };
    },
  }),
  defineTool({
    name: "set_account_archived",
    title: "Archive or restore account",
    description:
      "Archive a closed account or restore an archived one. Archiving is how accounts are retired — history and " +
      "transactions stay intact, but the account drops out of net worth, pickers and dashboards. " +
      "Accounts are never deleted.",
    idempotent: true,
    inputSchema: z.object({
      accountId: z.string(),
      archived: z.boolean().describe("true archives, false restores."),
    }),
    handler: async ({ accountId, archived }, { userId }) => ({
      account: accountView(toAccountDTO(await updateAccount(userId, accountId, { archived }))),
    }),
  }),
];
