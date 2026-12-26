import { userRoute } from "@/lib/api";
import { createTransfer } from "@/lib/ledger";
import { toTransactionDTO } from "@/lib/transactions";
import { transferInput } from "@/lib/validation";

export const POST = userRoute(async ({ userId, body }) => {
  const { transferGroupId, out } = await createTransfer(userId, await body(transferInput));
  return { transfer: { transferGroupId, out: toTransactionDTO(out) } };
}, 201);
