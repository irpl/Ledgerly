import { userRoute } from "@/lib/api";
import { createBudgetLine, toBudgetLineDTO } from "@/lib/budget";
import { budgetLineInput } from "@/lib/validation";

export const POST = userRoute(
  async ({ userId, body }) => ({
    budgetLine: toBudgetLineDTO(await createBudgetLine(userId, await body(budgetLineInput))),
  }),
  201
);
