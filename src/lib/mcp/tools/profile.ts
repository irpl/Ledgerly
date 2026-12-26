// MCP tools: profile and preferences.
//
// Deliberately absent: changing the login email or password, and minting or
// revoking API tokens. A token must not be able to take over the account it
// was issued for or extend its own reach — those live in the web UI, behind a
// session.
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import { formatBudgetPeriod, resolveBudgetPeriod } from "@/lib/period";
import { updateProfile } from "@/lib/profile";
import { profileInput } from "@/lib/validation";
import { defineTool } from "@/lib/mcp/types";

export const profileTools = [
  defineTool({
    name: "get_profile",
    title: "Get profile",
    description:
      "Who this token belongs to, their budget-period anchor day and the current period's date range, the " +
      "inbound address bank alerts are forwarded to, and a count of what is stored. Good first call for " +
      "orienting yourself in an unfamiliar ledger.",
    readOnly: true,
    inputSchema: z.object({}),
    handler: async (_args, { userId, scope }) => {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: {
          forwardAddresses: { orderBy: { address: "asc" } },
          _count: {
            select: {
              accounts: true,
              categories: true,
              vendors: true,
              budgetLines: true,
              parserRules: true,
            },
          },
        },
      });
      const { id, email, displayName, role, createdAt, budgetStartDay } = user;
      const period = resolveBudgetPeriod(budgetStartDay);
      const domain = process.env.INBOUND_EMAIL_DOMAIN;
      return {
        user: { id, email, displayName, role, memberSince: createdAt },
        budgetPeriod: {
          startDay: budgetStartDay,
          current: period.label,
          range: formatBudgetPeriod(period),
          start: period.start,
          end: period.end,
        },
        emailIngestion: {
          inboundAddress: domain ? `${user.inboundKey}@${domain}` : null,
          forwardFromAddresses: user.forwardAddresses.map((f) => f.address),
        },
        counts: user._count,
        tokenScope: scope,
      };
    },
  }),
  defineTool({
    name: "update_profile",
    title: "Update profile",
    description:
      "Change the display name or the budget-period anchor day. The anchor day is the day of the month budget " +
      "periods start on — 25 means periods run the 25th to the 24th, matching a pay cycle; 1 means calendar " +
      "months. Short months clamp (31 becomes the 28th in February). The login email and password can only be " +
      "changed in the web app.",
    inputSchema: profileInput.omit({ email: true }),
    handler: async (args, { userId }) => {
      if (Object.keys(args).length === 0) {
        throw new AppError("Pass displayName, budgetStartDay, or both.");
      }
      const user = await updateProfile(userId, args);
      const period = resolveBudgetPeriod(user.budgetStartDay);
      return {
        user,
        budgetPeriod: { current: period.label, range: formatBudgetPeriod(period) },
      };
    },
  }),
];
