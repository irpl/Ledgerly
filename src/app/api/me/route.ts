import { userRoute } from "@/lib/api";
import { updateProfile } from "@/lib/profile";
import { profileInput } from "@/lib/validation";

export const PATCH = userRoute(async ({ userId, body }) => ({
  user: await updateProfile(userId, await body(profileInput)),
}));
