import { userRoute } from "@/lib/api";
import { AppError, uniqueOr } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { forwardAddressInput } from "@/lib/validation";

const TAKEN = "That address is already registered, by you or another user.";

export const POST = userRoute(async ({ userId, body }) => {
  const { address } = await body(forwardAddressInput);
  // Whoever registers an address receives the mail forwarded from it.
  if (await prisma.user.count({ where: { email: address, id: { not: userId } } })) {
    throw new AppError(TAKEN, 409);
  }
  const forwardAddress = await uniqueOr(
    TAKEN,
    prisma.forwardAddress.create({
      data: { userId, address },
      select: { id: true, address: true },
    })
  );
  return { forwardAddress };
}, 201);
