import { userRoute } from "@/lib/api";
import { ROTATE_SESSIONS, unstable_update } from "@/lib/auth";

/**
 * DELETE /api/me/sessions — log out every other device. Bumps the user's
 * sessionVersion (invalidating every issued JWT), then re-issues this
 * device's cookie with the new version so the caller stays signed in.
 * MCP bearer tokens are separate and are not affected.
 */
export const DELETE = userRoute(async () => {
  await unstable_update(ROTATE_SESSIONS);
});
