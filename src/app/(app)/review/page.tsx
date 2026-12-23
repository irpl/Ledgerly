import { prisma } from "@/lib/prisma";
import { getAdminUser, requireUserId } from "@/lib/current-user";
import { toAccountDTO } from "@/lib/accounts";
import { toTransactionDTO } from "@/lib/transactions";
import { findPossibleDuplicate } from "@/lib/duplicates";
import {
  ReviewQueue,
  type PendingItem,
  type UnmatchedEmail,
  type RuleItem,
} from "@/components/review-queue";
import { UnroutedEmails } from "@/components/unrouted-emails";
import { PARSER_RULE_ORDER } from "@/lib/email-parser";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const userId = await requireUserId();
  const [pendingRows, emailRows, ruleRows, accounts] = await Promise.all([
    prisma.transaction.findMany({
      where: { status: "pending_review", account: { userId } },
      include: { account: true, category: true, vendor: true, rawEmail: true },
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
    prisma.account.findMany({
      where: { userId, archived: false },
      include: { loanDetails: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  // Admins also see unrouted emails (no user matched) and can assign them.
  const admin = await getAdminUser();
  const [unroutedRows, allUsers] = admin
    ? await Promise.all([
        prisma.rawEmail.findMany({
          where: { userId: null },
          orderBy: { receivedAt: "desc" },
          take: 50,
        }),
        prisma.user.findMany({
          select: { id: true, email: true, displayName: true },
          orderBy: { email: "asc" },
        }),
      ])
    : [[], []];

  const duplicates = await Promise.all(pendingRows.map(findPossibleDuplicate));
  const pending: PendingItem[] = pendingRows.map((t, i) => ({
    ...toTransactionDTO(t),
    duplicateOf: duplicates[i],
    email: t.rawEmail ? { from: t.rawEmail.fromAddress, subject: t.rawEmail.subject } : null,
  }));
  const unmatchedEmails: UnmatchedEmail[] = emailRows.map((e) => ({
    id: e.id,
    fromAddress: e.fromAddress,
    subject: e.subject,
    body: e.body.length > 4000 ? `${e.body.slice(0, 4000)}…` : e.body,
    missingAmount: !/\d\.\d{2}\b/.test(e.body),
    receivedAt: e.receivedAt.toISOString(),
    parseStatus: e.parseStatus,
    parseError: e.parseError,
  }));
  const rules: RuleItem[] = ruleRows.map((r) => ({
    id: r.id,
    name: r.name,
    senderMatch: r.senderMatch,
    subjectPattern: r.subjectPattern,
    bodyPattern: r.bodyPattern,
    defaultDirection: r.defaultDirection,
    accountId: r.accountId,
    accountName: r.account.name,
    priority: r.priority,
    parsedEmails: r._count.rawEmails,
  }));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Review</h1>
      <p className="text-sm text-muted max-w-2xl">
        Bank-alert emails land here first. Nothing affects a balance until you confirm
        it. Emails that no rule matched can be turned into rules below.
      </p>
      <ReviewQueue
        pending={pending}
        unmatchedEmails={unmatchedEmails}
        rules={rules}
        accounts={accounts.map(toAccountDTO)}
      />
      {admin && unroutedRows.length > 0 && (
        <UnroutedEmails
          emails={unroutedRows.map((e) => ({
            id: e.id,
            fromAddress: e.fromAddress,
            toAddress: e.toAddress,
            subject: e.subject,
            receivedAt: e.receivedAt.toISOString(),
          }))}
          users={allUsers.map((u) => ({
            id: u.id,
            label: u.displayName ? `${u.displayName} (${u.email})` : u.email,
          }))}
        />
      )}
    </div>
  );
}
