import { userRoute } from "@/lib/api";
import { createTransaction } from "@/lib/ledger";
import { toTransactionDTO } from "@/lib/transactions";
import { transactionInput } from "@/lib/validation";

export const POST = userRoute(
  async ({ userId, body }) => ({
    transaction: toTransactionDTO(await createTransaction(userId, await body(transactionInput))),
  }),
  201
);
