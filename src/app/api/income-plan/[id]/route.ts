import { userRoute } from "@/lib/api";
import { deleteIncomeEntry, updateIncomeEntry } from "@/lib/budget";
import { incomePlanInput } from "@/lib/validation";

export const PATCH = userRoute(async ({ userId, id, body }) => ({
  incomePlan: await updateIncomeEntry(userId, id, await body(incomePlanInput.partial())),
}));

export const DELETE = userRoute(async ({ userId, id }) => {
  await deleteIncomeEntry(userId, id);
});
