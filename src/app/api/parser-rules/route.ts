import { userRoute } from "@/lib/api";
import { createParserRule } from "@/lib/parser-rules";
import { parserRuleInput } from "@/lib/validation";

export const POST = userRoute(
  async ({ userId, body }) => ({
    rule: await createParserRule(userId, await body(parserRuleInput)),
  }),
  201
);
