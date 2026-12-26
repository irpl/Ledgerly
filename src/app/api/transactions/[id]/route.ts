import { userRoute } from "@/lib/api";
import { deleteTransaction, updateTransaction } from "@/lib/ledger";
import { toTransactionDTO } from "@/lib/transactions";
import { transactionInput } from "@/lib/validation";

/** The form sends the whole transaction, so an optional field left out is cleared. */
export const PATCH = userRoute(async ({ userId, id, body }) => {
  const cleared = { categoryId: null, vendorName: null, description: null, notes: null };
  const data = { ...cleared, ...(await body(transactionInput)) };
  return { transaction: toTransactionDTO(await updateTransaction(userId, id, data)) };
});

export const DELETE = userRoute(async ({ userId, id }) => {
  const { transferGroupId } = await deleteTransaction(userId, id);
  return { ok: true, deletedGroup: transferGroupId !== null };
});
