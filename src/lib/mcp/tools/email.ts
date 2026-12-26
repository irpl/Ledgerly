// MCP tools: the review queue, and the parser rules that turn bank-alert
// emails into transactions.
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { PARSER_RULE_ORDER, reparseEmail } from "@/lib/email-parser";
import { confirmTransaction } from "@/lib/ledger";
import { createParserRule, deleteParserRule, updateParserRule } from "@/lib/parser-rules";
import { TRANSACTION_INCLUDE } from "@/lib/transactions";
import { BODY_PATTERN_HELP, parserRuleInput } from "@/lib/validation";
import { defineTool } from "@/lib/mcp/types";
import { emailView, transactionView } from "@/lib/mcp/shared";

export const emailTools = [
  defineTool({
    name: "list_review_queue",
    title: "List the review queue",
    description:
      "Transactions parsed from bank-alert emails that are waiting for confirmation, plus emails no parser rule " +
      "matched. Pending transactions do not affect balances until confirmed with confirm_transaction. " +
      "Unmatched emails usually mean a parser rule is missing — see list_parser_rules and create_parser_rule.",
    readOnly: true,
    inputSchema: z.object({
      emailLimit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(10)
        .describe("How many unmatched emails to return."),
    }),
    handler: async ({ emailLimit }, { userId }) => {
      const [pending, emails] = await Promise.all([
        prisma.transaction.findMany({
          where: { status: "pending_review", account: { userId } },
          include: { ...TRANSACTION_INCLUDE, rawEmail: true },
          orderBy: { createdAt: "desc" },
        }),
        prisma.rawEmail.findMany({
          where: { userId, parseStatus: { in: ["unparsed", "failed"] } },
          orderBy: { receivedAt: "desc" },
          take: emailLimit,
        }),
      ]);
      return {
        pending: pending.map((t) => ({ ...transactionView(t), email: emailView(t.rawEmail) })),
        unmatchedEmails: emails.map((email) => ({
          ...emailView(email),
          parseStatus: email.parseStatus,
          // For failed emails: every rule that was tried and why each one didn't fit.
          parseError: email.parseError,
          // Enough body to write a parser rule against without dumping whole alerts.
          bodyPreview: email.body.slice(0, 1000),
        })),
      };
    },
  }),
  defineTool({
    name: "confirm_transaction",
    title: "Confirm a pending transaction",
    description:
      "Accept a transaction that came from a bank alert. Only on confirmation does it count toward the account " +
      "balance. Review the amount, account and category first — update_transaction can fix them beforehand.",
    inputSchema: z.object({
      transactionId: z.string(),
      categoryId: z
        .string()
        .optional()
        .describe("Set the category in the same step; it is remembered for the vendor."),
    }),
    handler: async ({ transactionId, categoryId }, { userId }) => ({
      transaction: transactionView(await confirmTransaction(userId, transactionId, categoryId)),
    }),
  }),
  defineTool({
    name: "reparse_email",
    title: "Re-run parser rules on an email",
    description:
      "Re-run the parser rules against a stored email — the way to test a rule you just created or fixed. " +
      "Every rule whose sender and subject match is tried in priority order; the first whose body pattern " +
      "parses creates a pending-review transaction. A `failed` outcome lists each rule tried in `attempts`.",
    inputSchema: z.object({ emailId: z.string().describe("Id from list_review_queue.") }),
    handler: async ({ emailId: id }, { userId }) => ({
      outcome: await reparseEmail({ id, userId }),
    }),
  }),
  defineTool({
    name: "list_parser_rules",
    title: "List parser rules",
    description:
      "The rules that match incoming bank alerts and turn them into pending transactions, with how many emails " +
      "each has successfully parsed, in the order they are tried. A sender whose alerts keep landing in the review queue unmatched needs a new rule.",
    readOnly: true,
    inputSchema: z.object({}),
    handler: async (_args, { userId }) => {
      const rules = await prisma.parserRule.findMany({
        where: { userId },
        omit: { userId: true },
        include: {
          account: { select: { name: true } },
          _count: { select: { rawEmails: { where: { parseStatus: "parsed" } } } },
        },
        orderBy: PARSER_RULE_ORDER,
      });
      return {
        rules: rules.map(({ _count, account, ...rule }) => ({
          ...rule,
          account: account.name,
          parsedEmails: _count.rawEmails,
        })),
      };
    },
  }),
  defineTool({
    name: "create_parser_rule",
    title: "Create parser rule",
    description:
      "Teach Ledgerly to read a bank's alert emails. `senderMatch` picks the emails (substring of the sender " +
      "address), `bodyPattern` pulls the fields out of the body. Write the pattern against a real email from " +
      "list_review_queue, then check it with reparse_email. " +
      BODY_PATTERN_HELP,
    inputSchema: parserRuleInput.extend({
      defaultDirection: parserRuleInput.shape.defaultDirection.default("outflow"),
    }),
    handler: async (args, { userId }) => ({ rule: await createParserRule(userId, args) }),
  }),
  defineTool({
    name: "update_parser_rule",
    title: "Update parser rule",
    description:
      "Fix a rule that matches the wrong emails or extracts the wrong fields, then re-test it with reparse_email " +
      "against an email in the review queue. " +
      BODY_PATTERN_HELP,
    inputSchema: parserRuleInput.partial().extend({ ruleId: z.string() }),
    handler: async ({ ruleId, ...data }, { userId }) => ({
      rule: await updateParserRule(userId, ruleId, data),
    }),
  }),
  defineTool({
    name: "delete_parser_rule",
    title: "Delete parser rule",
    description:
      "Remove a parser rule. Transactions it already created stay; future alerts from that sender land in the " +
      "review queue unmatched.",
    destructive: true,
    inputSchema: z.object({ ruleId: z.string() }),
    handler: async ({ ruleId }, { userId }) => ({
      deleted: true,
      name: (await deleteParserRule(userId, ruleId)).name,
    }),
  }),
];
