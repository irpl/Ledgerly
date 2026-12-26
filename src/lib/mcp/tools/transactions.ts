// MCP tools: transactions and transfers.
import { z } from "zod";
import { requireAccount } from "@/lib/accounts";
import { requireCategory } from "@/lib/categories";
import { AppError, found } from "@/lib/errors";
import {
  createTransaction,
  createTransfer,
  deleteTransaction,
  updateTransaction,
  updateTransfer,
} from "@/lib/ledger";
import { prisma } from "@/lib/prisma";
import { transactionTotals, transactionWhere } from "@/lib/transaction-search";
import { TRANSACTION_INCLUDE } from "@/lib/transactions";
import { instant, instantEnd, transactionInput, transferInput } from "@/lib/validation";
import { defineTool } from "@/lib/mcp/types";
import { emailView, toMajor, transactionView } from "@/lib/mcp/shared";

const transferView = (t: Awaited<ReturnType<typeof createTransfer>>) => ({
  transferGroupId: t.transferGroupId,
  out: transactionView(t.out),
  in: transactionView(t.in),
});

export const transactionTools = [
  defineTool({
    name: "list_transactions",
    title: "List transactions",
    description:
      "Search transactions across every account, newest first. Filters combine (AND). Amounts are signed major " +
      "units: out negative, in positive. `totalsByCurrency` covers every matching transaction, not just the " +
      "returned page, so it answers 'how much did I spend on X' directly; it leaves out ones still pending " +
      'review unless `status` is "pending_review". Set `excludeTransfers` for spending questions — ' +
      "transfers move money between the user's own accounts and are not income or expense.",
    readOnly: true,
    inputSchema: z.object({
      accountId: z.string().optional(),
      categoryId: z
        .string()
        .nullish()
        .describe("null finds transactions with no category (transfers left out)."),
      direction: z.enum(["out", "in"]).optional().describe("out = spending, in = income."),
      status: z.enum(["confirmed", "pending_review"]).optional(),
      source: z.enum(["manual", "email"]).optional(),
      from: instant.optional().describe("Earliest date, inclusive. YYYY-MM-DD or ISO timestamp."),
      to: instantEnd.optional().describe("Latest date, inclusive. YYYY-MM-DD or ISO timestamp."),
      search: z
        .string()
        .optional()
        .describe("Case-insensitive text match on description, notes or vendor name."),
      excludeTransfers: z.boolean().default(false),
      limit: z.number().int().min(1).max(200).default(50),
      cursor: z.string().optional().describe("`nextCursor` from a previous call."),
    }),
    handler: async ({ limit, cursor, ...filters }, { userId }) => {
      if (filters.accountId) await requireAccount(userId, filters.accountId);
      if (filters.categoryId) await requireCategory(userId, filters.categoryId);
      const where = transactionWhere(userId, filters);
      const after = cursor ? { id: cursor } : undefined;
      if (after && !(await prisma.transaction.count({ where: { ...after, account: { userId } } }))) {
        throw new AppError("That cursor no longer exists. Start again without one.");
      }
      const [rows, matchCount, totals] = await Promise.all([
        prisma.transaction.findMany({
          where,
          include: TRANSACTION_INCLUDE,
          orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          cursor: after,
          skip: after && 1,
        }),
        prisma.transaction.count({ where }),
        transactionTotals({ ...where, status: filters.status ?? "confirmed" }),
      ]);
      const page = rows.slice(0, limit);
      return {
        transactions: page.map(transactionView),
        matchCount,
        totalsByCurrency: Object.fromEntries(
          totals.map((t) => [
            t.currency,
            { in: toMajor(t.in), out: toMajor(t.out), net: toMajor(t.in - t.out), count: t.count },
          ])
        ),
        nextCursor: rows.length > limit ? page[limit - 1].id : null,
      };
    },
  }),
  defineTool({
    name: "get_transaction",
    title: "Get transaction",
    description:
      "One transaction in full, including the source email when it came from a bank alert.",
    readOnly: true,
    inputSchema: z.object({ transactionId: z.string() }),
    handler: async ({ transactionId: id }, { userId }) => {
      const transaction = found(
        await prisma.transaction.findFirst({
          where: { id, account: { userId } },
          include: { ...TRANSACTION_INCLUDE, rawEmail: true },
        }),
        "transaction",
        id
      );
      return { transaction: transactionView(transaction), email: emailView(transaction.rawEmail) };
    },
  }),
  defineTool({
    name: "create_transaction",
    title: "Record a transaction",
    description:
      "Record one transaction and update the account balance. `amount` is always positive — `direction` carries " +
      'the sign ("out" for spending, "in" for income). "in" under an expense category is a refund or payback: it ' +
      "lowers that category's spending instead of counting as income. To move money between the user's own accounts use " +
      "create_transfer instead, so both sides stay linked. `vendorName` feeds the vendor memory used for " +
      "autocomplete and default categories.",
    inputSchema: transactionInput,
    handler: async (args, { userId }) => ({
      transaction: transactionView(await createTransaction(userId, args)),
    }),
  }),
  defineTool({
    name: "update_transaction",
    title: "Update transaction",
    description:
      "Edit a transaction — recategorize it, fix an amount or date, move it to another account. Only the fields " +
      "you pass change, and balances are recomputed. For a transfer use update_transfer instead.",
    inputSchema: transactionInput.partial().extend({
      transactionId: z.string(),
      accountId: z.string().optional().describe("Move the transaction to another account."),
      categoryId: z.string().nullish().describe("null clears the category."),
    }),
    handler: async ({ transactionId, ...data }, { userId }) => ({
      transaction: transactionView(await updateTransaction(userId, transactionId, data)),
    }),
  }),
  defineTool({
    name: "delete_transaction",
    title: "Delete transaction",
    description:
      "Delete a transaction and recompute the account balance. Deleting either leg of a transfer removes both. " +
      "An email-sourced transaction leaves its email behind, marked ignored so it does not return to the review " +
      "queue. This cannot be undone — confirm with the user first.",
    destructive: true,
    inputSchema: z.object({ transactionId: z.string() }),
    handler: async ({ transactionId }, { userId }) => {
      const { count, transferGroupId } = await deleteTransaction(userId, transactionId);
      return { deleted: true, deletedLegs: count, ...(transferGroupId ? { transferGroupId } : {}) };
    },
  }),
  defineTool({
    name: "create_transfer",
    title: "Transfer between accounts",
    description:
      "Move money between two of the user's own accounts. Writes both legs at once and links them, so the pair " +
      "stays consistent and is excluded from income/expense rollups. Paying down a credit card or loan is a " +
      "transfer, not an expense. When the accounts use different currencies, pass `toAmount` — the amount that " +
      "actually landed.",
    inputSchema: transferInput,
    handler: async (args, { userId }) => transferView(await createTransfer(userId, args)),
  }),
  defineTool({
    name: "update_transfer",
    title: "Update transfer",
    description:
      "Correct a transfer: both legs are rewritten together and every account involved is rebalanced. Send the " +
      "whole transfer as it should be, not only what changed. `transferGroupId` is on either leg.",
    idempotent: true,
    inputSchema: transferInput.safeExtend({ transferGroupId: z.string() }),
    handler: async ({ transferGroupId, ...data }, { userId }) =>
      transferView(await updateTransfer(userId, transferGroupId, data)),
  }),
];
