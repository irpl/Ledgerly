import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";
import { budgetLineInput } from "@/lib/validation";
import { normalizedMonthly } from "@/lib/budget-shared";
import { BUDGET_LINE_INCLUDE as INCLUDE, toBudgetLineDTO } from "@/lib/budget";
import { majorToMinor } from "@/lib/money";
import { ownsAccount, ownsCategory } from "@/lib/ownership";
import {
  loanLinkConflict,
  loanSplitError,
  loanSplitsWrite,
  nextLoanLinkedFrom,
  resyncLoanCategories,
} from "@/lib/loan-links";
import { isoToDateColumn } from "@/lib/bills-shared";
import { billFieldChanges } from "@/lib/bills";
import {
  recordBudgetLineDeletion,
  recordBudgetLineRevision,
  scheduleBudgetLineChange,
  schedulePeriodError,
} from "@/lib/budget-history";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const existing = await prisma.budgetLine.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const parsed = budgetLineInput.partial().safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  const data = parsed.data;
  if (
    (data.categoryId && !(await ownsCategory(userId, data.categoryId))) ||
    (data.fundingAccountId && !(await ownsAccount(userId, data.fundingAccountId)))
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const nextCategoryId = data.categoryId ?? existing.categoryId;
  const nextLoanAccountId =
    data.loanAccountId !== undefined ? data.loanAccountId : existing.loanAccountId;
  const conflict = await loanLinkConflict(userId, {
    id,
    categoryId: nextCategoryId,
    loanAccountId: nextLoanAccountId,
  });
  if (conflict) return NextResponse.json({ error: conflict }, { status: 400 });
  const splitError = await loanSplitError(
    userId,
    {
      loanAccountId: nextLoanAccountId,
      fundingAccountId: data.fundingAccountId ?? existing.fundingAccountId,
    },
    data.loanSplits ?? []
  );
  if (splitError) return NextResponse.json({ error: splitError }, { status: 400 });

  if (data.effectivePeriod) {
    const periodError = await schedulePeriodError(userId, data.effectivePeriod);
    if (periodError) return NextResponse.json({ error: periodError }, { status: 400 });
    if ([data.loanAccountId, data.countPast, data.loanSplits, data.dueDate, data.billMatch].some((v) => v !== undefined)) {
      return NextResponse.json(
        { error: "Loan and bill settings can only be changed from now." },
        { status: 400 }
      );
    }
    await scheduleBudgetLineChange(
      prisma,
      existing,
      {
        name: data.name,
        categoryId: data.categoryId,
        amount: data.amount !== undefined ? BigInt(majorToMinor(data.amount)) : undefined,
        frequency: data.frequency,
        paymentMethod: data.paymentMethod,
        fundingAccountId: data.fundingAccountId,
        active: data.active,
      },
      data.effectivePeriod
    );
    return NextResponse.json({ scheduled: data.effectivePeriod });
  }

  // Editing amount or frequency recomputes the derived monthly figure.
  const nextAmount =
    data.amount !== undefined ? majorToMinor(data.amount) : Number(existing.amount);
  const nextFrequency =
    data.frequency ?? (existing.frequency as NonNullable<typeof data.frequency>);

  const billChanges = await billFieldChanges(existing, {
    dueDate:
      data.dueDate === undefined ? undefined : data.dueDate ? isoToDateColumn(data.dueDate) : null,
    frequency: data.frequency,
    billMatch: data.billMatch,
  });

  const line = await prisma.$transaction(async (tx) => {
    const updated = await tx.budgetLine.update({
      where: { id },
      data: {
        name: data.name,
        categoryId: data.categoryId,
        amount: data.amount !== undefined ? BigInt(nextAmount) : undefined,
        frequency: data.frequency,
        paymentMethod: data.paymentMethod,
        fundingAccountId: data.fundingAccountId,
        normalizedMonthly: BigInt(normalizedMonthly(nextAmount, nextFrequency)),
        active: data.active,
        loanAccountId: nextLoanAccountId,
        loanLinkedFrom: nextLoanLinkedFrom(existing, nextLoanAccountId, data.countPast),
        loanSplits: loanSplitsWrite(data.loanSplits, nextLoanAccountId !== existing.loanAccountId),
        ...billChanges,
      },
      include: INCLUDE,
    });
    await recordBudgetLineRevision(tx, updated);
    return updated;
  });
  if (existing.loanAccountId || nextLoanAccountId) {
    await resyncLoanCategories(userId, [existing.categoryId, nextCategoryId]);
  }
  return NextResponse.json({ budgetLine: toBudgetLineDTO(line) });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const existing = await prisma.budgetLine.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.$transaction(async (tx) => {
    await recordBudgetLineDeletion(tx, existing);
    await tx.budgetLine.delete({ where: { id } });
  });
  if (existing.loanAccountId) await resyncLoanCategories(userId, [existing.categoryId]);
  return NextResponse.json({ ok: true });
}
