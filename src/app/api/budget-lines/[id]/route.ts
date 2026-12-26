import { userRoute } from "@/lib/api";
import { deleteBudgetLine, toBudgetLineDTO, updateBudgetLine } from "@/lib/budget";
import { budgetLineInput } from "@/lib/validation";

export const PATCH = userRoute(async ({ userId, id, body }) => {
  const line = await updateBudgetLine(userId, id, await body(budgetLineInput.partial()));
  return { budgetLine: toBudgetLineDTO(line) };
});

export const DELETE = userRoute(async ({ userId, id }) => {
  await deleteBudgetLine(userId, id);
});
