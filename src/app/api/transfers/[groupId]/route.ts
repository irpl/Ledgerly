import { userRoute } from "@/lib/api";
import { updateTransfer } from "@/lib/ledger";
import { toTransactionDTO } from "@/lib/transactions";
import { transferInput } from "@/lib/validation";

/** Replace both legs of a transfer. Deleting goes through /api/transactions/[id]. */
export const PUT = userRoute(async ({ userId, id, body }) => {
  const { transferGroupId, out } = await updateTransfer(userId, id, await body(transferInput));
  return { transfer: { transferGroupId, out: toTransactionDTO(out) } };
});
