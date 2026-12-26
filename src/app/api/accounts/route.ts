import { createAccount, toAccountDTO } from "@/lib/accounts";
import { userRoute } from "@/lib/api";
import { accountInput } from "@/lib/validation";

export const POST = userRoute(
  async ({ userId, body }) => ({
    account: toAccountDTO(await createAccount(userId, await body(accountInput))),
  }),
  201
);
