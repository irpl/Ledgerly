// Personal API tokens for the MCP server. Session-authenticated (the signed-in
// user manages their own tokens) — an API token can never reach these routes,
// so a token cannot mint another token.
import { userRoute } from "@/lib/api";
import { createApiToken } from "@/lib/api-tokens";
import { apiTokenInput } from "@/lib/validation";

const DAY_MS = 24 * 60 * 60 * 1000;

export const POST = userRoute(async ({ userId, body }) => {
  const { name, scope, expiresInDays } = await body(apiTokenInput);
  // The only response that carries the secret; it is unrecoverable afterwards.
  return createApiToken(userId, {
    name,
    scope,
    expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * DAY_MS) : null,
  });
}, 201);
