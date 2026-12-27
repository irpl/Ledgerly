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

/** With `?pending`, only while it still waits in Review. */
export const DELETE = userRoute(async ({ req, userId, id }) => {
  const pendingOnly = req.nextUrl.searchParams.has("pending");
  const { transferGroupId } = await deleteTransaction(userId, id, pendingOnly);
  return { ok: true, deletedGroup: transferGroupId !== null };
});
