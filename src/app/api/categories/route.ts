import { userRoute } from "@/lib/api";
import { createCategory } from "@/lib/categories";
import { categoryInput } from "@/lib/validation";

export const POST = userRoute(
  async ({ userId, body }) => ({
    category: await createCategory(userId, await body(categoryInput)),
  }),
  201
);
