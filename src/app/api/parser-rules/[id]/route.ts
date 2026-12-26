import { userRoute } from "@/lib/api";
import { deleteParserRule, updateParserRule } from "@/lib/parser-rules";
import { parserRuleInput } from "@/lib/validation";

export const PATCH = userRoute(async ({ userId, id, body }) => ({
  rule: await updateParserRule(userId, id, await body(parserRuleInput.partial())),
}));

export const DELETE = userRoute(async ({ userId, id }) => {
  await deleteParserRule(userId, id);
});
