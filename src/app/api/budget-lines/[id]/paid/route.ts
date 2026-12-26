// Tick a bill's due date off by hand ("Mark paid"), or undo that tick.
import { userRoute } from "@/lib/api";
import { setBillPaid } from "@/lib/bills";
import { billPaidInput } from "@/lib/validation";

const setPaid = (paid: boolean) =>
  userRoute(async ({ userId, id, body }) => {
    await setBillPaid(userId, id, (await body(billPaidInput)).dueDate, paid);
  });

export const POST = setPaid(true);
export const DELETE = setPaid(false);
