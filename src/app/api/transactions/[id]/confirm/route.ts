import { z } from "zod";
import { userRoute } from "@/lib/api";
import { confirmTransaction } from "@/lib/ledger";
import { toTransactionDTO } from "@/lib/transactions";

// The body is optional; `categoryId` sets the category (null clears it) in the same step.
const confirmInput = z.object({ categoryId: z.string().min(1).nullish() }).nullable();

export const POST = userRoute(async ({ userId, id, body }) => {
  const input = await body(confirmInput);
  return { transaction: toTransactionDTO(await confirmTransaction(userId, id, input?.categoryId)) };
});
