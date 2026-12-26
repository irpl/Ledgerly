import { userRoute } from "@/lib/api";
import { createIncomeEntry } from "@/lib/budget";
import { incomePlanInput } from "@/lib/validation";

export const POST = userRoute(
  async ({ userId, body }) => ({
    incomePlan: await createIncomeEntry(userId, await body(incomePlanInput)),
  }),
  201
);
