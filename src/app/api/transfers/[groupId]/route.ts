import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";
import { transferInput } from "@/lib/validation";
import { recomputeBalance } from "@/lib/accounts";
import { majorToMinor } from "@/lib/money";

type Params = { params: Promise<{ groupId: string }> };

/** Edit both legs of a transfer together so they always stay in step. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { groupId } = await params;
  const legs = await prisma.transaction.findMany({
    where: { transferGroupId: groupId, loanSourceId: null, account: { userId } },
  });
  const outLeg = legs.find((l) => l.amount < 0n);
  const inLeg = legs.find((l) => l.amount > 0n);
  if (legs.length !== 2 || !outLeg || !inLeg) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const parsed = transferInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  const data = parsed.data;
  const [from, to] = await Promise.all([
    prisma.account.findFirst({ where: { id: data.fromAccountId, userId } }),
    prisma.account.findFirst({ where: { id: data.toAccountId, userId } }),
  ]);
  if (!from || !to) return NextResponse.json({ error: "Account not found" }, { status: 400 });
  if (from.currency !== to.currency && data.toAmount == null) {
    return NextResponse.json(
      { error: `Accounts use different currencies (${from.currency} → ${to.currency}); specify the amount received.` },
      { status: 400 }
    );
  }
  const occurredAt = new Date(data.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  const shared = {
    occurredAt,
    description: data.description ?? `Transfer: ${from.name} → ${to.name}`,
    ...(data.notes !== undefined ? { notes: data.notes } : {}),
  };
  await prisma.$transaction([
    prisma.transaction.update({
      where: { id: outLeg.id },
      data: { ...shared, accountId: from.id, amount: -BigInt(majorToMinor(data.amount)) },
    }),
    prisma.transaction.update({
      where: { id: inLeg.id },
      data: { ...shared, accountId: to.id, amount: BigInt(majorToMinor(data.toAmount ?? data.amount)) },
    }),
  ]);
  for (const id of new Set([outLeg.accountId, inLeg.accountId, from.id, to.id])) {
    await recomputeBalance(id);
  }
  return NextResponse.json({ ok: true });
}
