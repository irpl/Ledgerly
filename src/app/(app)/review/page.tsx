import { prisma } from "@/lib/prisma";
import { getAdminUser, requireUserId } from "@/lib/current-user";
import { possibleDuplicates, toTransactionDTO, TRANSACTION_INCLUDE } from "@/lib/transactions";
import { PARSER_RULE_ORDER } from "@/lib/email-parser";
import { localDate } from "@/lib/dates";
import { loadAccounts, loadCategories } from "@/lib/page-data";
import { ReviewQueue } from "@/components/review-queue";
import { UnroutedEmails } from "@/components/unrouted-emails";
import { Page } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Admins also see emails no user matched, and can assign them. */
async function Unrouted() {
  if (!(await getAdminUser())) return null;
  const emails = await prisma.rawEmail.findMany({
    where: { userId: null },
    orderBy: { receivedAt: "desc" },
    take: 50,
    select: { id: true, fromAddress: true, toAddress: true, subject: true, receivedAt: true },
  });
  if (emails.length === 0) return null;
  const users = await prisma.user.findMany({
    select: { id: true, email: true, displayName: true },
    orderBy: { email: "asc" },
  });
  return (
    <UnroutedEmails
      emails={emails.map((e) => ({ ...e, receivedAt: localDate(e.receivedAt) }))}
      users={users.map((u) => [u.id, u.displayName ? `${u.displayName} (${u.email})` : u.email])}
    />
  );
}

export default async function ReviewPage() {
  const userId = await requireUserId();
  const [pending, emails, rules, accounts, categories] = await Promise.all([
    prisma.transaction.findMany({
      where: { status: "pending_review", account: { userId } },
      include: { ...TRANSACTION_INCLUDE, rawEmail: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.rawEmail.findMany({
      where: { userId, parseStatus: { in: ["unparsed", "failed"] } },
      orderBy: { receivedAt: "desc" },
      take: 50,
    }),
    prisma.parserRule.findMany({
      where: { userId },
      include: {
        account: { select: { name: true } },
        _count: { select: { rawEmails: { where: { parseStatus: "parsed" } } } },
      },
      orderBy: PARSER_RULE_ORDER,
    }),
    loadAccounts(userId, {}),
    loadCategories(userId, [{ name: "asc" }, { kind: "asc" }]),
  ]);
  const duplicates = await possibleDuplicates(userId, pending);
  for (const twin of duplicates.values()) twin.occurredAt = localDate(twin.occurredAt);

  return (
    <Page title="Review">
      <p className="text-sm text-muted max-w-2xl">
        Bank-alert emails land here first. Nothing affects a balance until you confirm
        it. Emails that no rule matched can be recorded by hand or turned into rules below.
      </p>
      <ReviewQueue
        pending={pending.map((t) => ({
          ...toTransactionDTO(t),
          email: t.rawEmail && { from: t.rawEmail.fromAddress, subject: t.rawEmail.subject },
          date: localDate(t.occurredAt),
          duplicate: duplicates.get(t.id) ?? null,
        }))}
        unmatchedEmails={emails.map((e) => ({
          ...e,
          missingAmount: !/\d\.\d{2}\b/.test(e.body),
          receivedAt: localDate(e.receivedAt),
          body: e.body.length > 4000 ? `${e.body.slice(0, 4000)}…` : e.body,
        }))}
        rules={rules.map(({ account, _count, ...rule }) => ({
          ...rule,
          accountName: account.name,
          parsedEmails: _count.rawEmails,
        }))}
        accounts={accounts}
        categories={categories}
      />
      <Unrouted />
    </Page>
  );
}
