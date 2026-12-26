import { userRoute } from "@/lib/api";
import { deleteCategory, updateCategory } from "@/lib/categories";
import { categoryInput } from "@/lib/validation";

export const PATCH = userRoute(async ({ userId, id, body }) => ({
  category: await updateCategory(userId, id, await body(categoryInput.partial())),
}));

export const DELETE = userRoute(async ({ userId, id }) => ({
  ok: true,
  orphanedTransactions: await deleteCategory(userId, id),
}));
