// Cancel a change to a budget line that was to start in a coming period.
import { userRoute } from "@/lib/api";
import { cancelScheduledChange } from "@/lib/budget";
import { scheduledChangeInput } from "@/lib/validation";

export const DELETE = userRoute(async ({ userId, id, body }) => {
  await cancelScheduledChange(userId, id, (await body(scheduledChangeInput)).period);
});
