import { toAccountDTO, updateAccount } from "@/lib/accounts";
import { userRoute } from "@/lib/api";
import { accountPatch } from "@/lib/validation";

export const PATCH = userRoute(async ({ userId, id, body }) => ({
  account: toAccountDTO(await updateAccount(userId, id, await body(accountPatch))),
}));
