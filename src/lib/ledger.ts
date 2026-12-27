// Server-only: every write to the ledger goes through here, from the web API and
// the MCP tools alike. Each function saves the transaction, its loan mirror and
// the cached balances in one database transaction, so a failure part-way can't
// leave a balance that disagrees with its rows.
import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { userTransaction } from "@/lib/prisma";
import { recomputeBalances, requireAccount } from "@/lib/accounts";
import { requireCategory } from "@/lib/categories";
import { localDate } from "@/lib/dates";
import { ALREADY_PARSED } from "@/lib/email-parser";
import { AppError, found, uniqueOr } from "@/lib/errors";
import { syncLoanPayments } from "@/lib/loan-links";
import {
  possibleDuplicates,
  TRANSACTION_INCLUDE,
  transferDescription,
  upsertVendor,
} from "@/lib/transactions";
import type { TransactionInput, TransferInput } from "@/lib/validation";

const ALREADY_CONFIRMED = "That transaction is already confirmed.";

async function checkOwned(
  tx: Prisma.TransactionClient,
  userId: string,
  { accountId, categoryId }: Partial<TransactionInput>
): Promise<void> {
  if (accountId != null) await requireAccount(userId, accountId, tx);
  if (categoryId != null) await requireCategory(userId, categoryId, tx);
}

const signed = (amount: bigint, direction: "out" | "in") => (direction === "out" ? -amount : amount);

/** One of the user's transactions that may be changed: a mirrored loan payment may not. */
async function requireTransaction(tx: Prisma.TransactionClient, userId: string, id: string) {
  const existing = await tx.transaction.findFirst({
    where: { id, account: { userId } },
    include: { loanPayments: { select: { accountId: true } } },
  });
  if (existing?.loanSourceId) {
    throw new AppError(
      "This loan payment follows the transaction it came from. Change that one instead.",
      409
    );
  }
  return found(existing, "transaction", id);
}

/** Bring the loan mirror and every touched balance in line with a saved transaction. */
async function settle(tx: Prisma.TransactionClient, id: string, accountIds: string[]) {
  const loanIds = await syncLoanPayments(tx, { id });
  await recomputeBalances(tx, [...accountIds, ...loanIds]);
}

/** Refuse what looks like it was already recorded. */
async function checkNotDuplicate(
  tx: Prisma.TransactionClient,
  userId: string,
  t: { accountId: string; amount: bigint; occurredAt: Date }
) {
  const twin = (await possibleDuplicates(userId, [{ ...t, id: "" }], tx)).get("");
  if (!twin) return;
  const waiting = twin.status === "confirmed" ? "" : ", waiting in Review";
  const message = `This may already be recorded: ${twin.name} on ${localDate(twin.occurredAt)}${waiting}.`;
  throw new AppError(message, 409, [{ field: "allowDuplicate", problem: message }]);
}

/**
 * Record a confirmed transaction. With `rawEmailId` it is the one that bank alert was
 * about; with `allowDuplicate` false, one that looks recorded already is refused.
 */
export async function createTransaction(userId: string, data: TransactionInput) {
  const { vendorName, amount, direction, rawEmailId, allowDuplicate, ...fields } = data;
  const work = userTransaction(userId, async (tx) => {
    await checkOwned(tx, userId, data);
    if (rawEmailId) {
      const email = await tx.rawEmail.findFirst({
        where: { id: rawEmailId, userId },
        select: { transaction: { select: { id: true } } },
      });
      if (found(email, "email", rawEmailId).transaction) throw new AppError(ALREADY_PARSED, 409);
    }
    const entry = { ...fields, amount: signed(amount, direction) };
    if (allowDuplicate === false) await checkNotDuplicate(tx, userId, entry);
    const vendorId = await upsertVendor(tx, userId, vendorName, data.categoryId);
    const created = await tx.transaction.create({
      data: { ...entry, vendorId, rawEmailId, source: rawEmailId ? "email" : "manual" },
      include: TRANSACTION_INCLUDE,
    });
    if (rawEmailId) {
      await tx.rawEmail.update({
        where: { id: rawEmailId },
        data: { parseStatus: "parsed", parseError: null, createdTransactionId: created.id },
      });
    }
    await settle(tx, created.id, [created.accountId]);
    return created;
  });
  // A re-parse running at the same moment can record the email first.
  return rawEmailId ? uniqueOr(ALREADY_PARSED, work) : work;
}

/** Change the given fields; anything left undefined stays as it was. */
export async function updateTransaction(
  userId: string,
  id: string,
  data: Partial<TransactionInput>
) {
  return userTransaction(userId, async (tx) => {
    await checkOwned(tx, userId, data);
    const existing = await requireTransaction(tx, userId, id);
    if (existing.transferGroupId) {
      throw new AppError("This is one side of a transfer. Edit the transfer instead.", 409);
    }
    const was = existing.amount;
    const {
      vendorName,
      amount = was < 0n ? -was : was,
      direction = was < 0n ? "out" : "in",
      ...fields
    } = data;
    const categoryId = data.categoryId !== undefined ? data.categoryId : existing.categoryId;
    const vendorId =
      vendorName === undefined ? undefined : await upsertVendor(tx, userId, vendorName, categoryId);
    const updated = await tx.transaction.update({
      where: { id },
      data: { ...fields, vendorId, amount: signed(amount, direction) },
      include: TRANSACTION_INCLUDE,
    });
    await settle(tx, id, [existing.accountId, updated.accountId]);
    return updated;
  });
}

/**
 * Accept a pending transaction: only now does it affect the balance. A category
 * picked at the same time is saved and remembered for the vendor.
 */
export async function confirmTransaction(userId: string, id: string, categoryId?: string | null) {
  return userTransaction(userId, async (tx) => {
    await checkOwned(tx, userId, { categoryId });
    const { status } = await requireTransaction(tx, userId, id);
    if (status === "confirmed") throw new AppError(ALREADY_CONFIRMED, 409);
    const updated = await tx.transaction.update({
      where: { id },
      data: { status: "confirmed", categoryId },
      include: TRANSACTION_INCLUDE,
    });
    if (categoryId && updated.vendorId) {
      await tx.vendor.update({
        where: { id: updated.vendorId },
        data: { defaultCategoryId: categoryId },
      });
    }
    await settle(tx, id, [updated.accountId]);
    return updated;
  });
}

/**
 * Delete a transaction, or both legs when it is part of a transfer. Returns the rows removed.
 * With `pendingOnly` one that was confirmed meanwhile, say on another device, is kept.
 */
export async function deleteTransaction(userId: string, id: string, pendingOnly = false) {
  return userTransaction(userId, async (tx) => {
    const { status, transferGroupId, rawEmailId, loanPayments } = await requireTransaction(tx, userId, id);
    if (pendingOnly && status === "confirmed") throw new AppError(ALREADY_CONFIRMED, 409);
    const where = transferGroupId ? { transferGroupId } : { id };
    const rows = await tx.transaction.findMany({ where, select: { accountId: true } });
    // The foreign key removes the mirrored loan payments along with their source.
    await tx.transaction.deleteMany({ where });
    if (rawEmailId) {
      // Keep the email but mark it ignored so it doesn't return to the review queue.
      await tx.rawEmail.update({
        where: { id: rawEmailId },
        data: { parseStatus: "ignored", createdTransactionId: null },
      });
    }
    await recomputeBalances(tx, [...rows, ...loanPayments].map((row) => row.accountId));
    return { count: rows.length, transferGroupId };
  });
}

async function transferLegs(tx: Prisma.TransactionClient, userId: string, data: TransferInput) {
  if (data.fromAccountId === data.toAccountId) {
    throw new AppError("Source and destination accounts must differ.");
  }
  const from = await requireAccount(userId, data.fromAccountId, tx);
  const to = await requireAccount(userId, data.toAccountId, tx);
  if (from.currency !== to.currency && !data.toAmount) {
    throw new AppError(
      `These accounts use different currencies (${from.currency} → ${to.currency}). ` +
        "Give the amount received too (`toAmount`)."
    );
  }
  if (from.currency === to.currency && (data.toAmount ?? data.amount) !== data.amount) {
    throw new AppError(
      `Both accounts are in ${from.currency}, so the amount received has to equal the amount sent. ` +
        "Record a fee as its own expense."
    );
  }
  const shared = {
    occurredAt: data.occurredAt,
    description: data.description ?? transferDescription(from.name, to.name),
    notes: data.notes ?? null,
  };
  return [
    { ...shared, accountId: from.id, amount: -data.amount },
    { ...shared, accountId: to.id, amount: data.toAmount ?? data.amount },
  ];
}

export async function createTransfer(userId: string, data: TransferInput) {
  return userTransaction(userId, async (tx) => {
    const legs = await transferLegs(tx, userId, data);
    // Both legs share the seeded Transfer category when it still exists.
    const category = await tx.category.findUnique({
      where: { userId_name_kind: { userId, name: "Transfer", kind: "both" } },
    });
    const transferGroupId: string = randomUUID();
    const common = { transferGroupId, categoryId: category?.id };
    const create = (leg: (typeof legs)[number]) =>
      tx.transaction.create({ data: { ...leg, ...common }, include: TRANSACTION_INCLUDE });
    const out = await create(legs[0]);
    const into = await create(legs[1]);
    await recomputeBalances(tx, [out.accountId, into.accountId]);
    return { transferGroupId, out, in: into };
  });
}

/** Rewrite both legs of a transfer together, so the pair can never disagree. */
export async function updateTransfer(userId: string, transferGroupId: string, data: TransferInput) {
  return userTransaction(userId, async (tx) => {
    const legs = await transferLegs(tx, userId, data);
    const existing = await tx.transaction.findMany({
      where: { transferGroupId, loanSourceId: null, account: { userId } },
      orderBy: { amount: "asc" },
    });
    found(existing.length === 2 || null, "transfer", transferGroupId);
    const update = (i: 0 | 1) =>
      tx.transaction.update({
        where: { id: existing[i].id },
        data: legs[i],
        include: TRANSACTION_INCLUDE,
      });
    const out = await update(0);
    const into = await update(1);
    await recomputeBalances(tx, [...existing, out, into].map((leg) => leg.accountId));
    return { transferGroupId, out, in: into };
  });
}
