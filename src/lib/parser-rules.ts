// Server-only: the rules that turn bank-alert emails into transactions.
import { prisma } from "@/lib/prisma";
import { requireAccount } from "@/lib/accounts";
import { found } from "@/lib/errors";
import type { ParserRuleInput } from "@/lib/validation";

async function requireParserRule(userId: string, id: string) {
  return found(await prisma.parserRule.findFirst({ where: { id, userId } }), "parser rule", id);
}

export async function createParserRule(userId: string, data: ParserRuleInput) {
  await requireAccount(userId, data.accountId);
  return prisma.parserRule.create({ data: { ...data, userId } });
}

export async function updateParserRule(userId: string, id: string, data: Partial<ParserRuleInput>) {
  await requireParserRule(userId, id);
  if (data.accountId) await requireAccount(userId, data.accountId);
  return prisma.parserRule.update({ where: { id }, data });
}

export async function deleteParserRule(userId: string, id: string) {
  await requireParserRule(userId, id);
  return prisma.parserRule.delete({ where: { id } });
}
