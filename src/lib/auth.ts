import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { authConfig } from "@/lib/auth.config";
import { createRateLimiter } from "@/lib/rate-limit";

/** Failed or not, 20 tries per email every 15 minutes; a successful sign-in resets it. */
const loginLimiter = createRateLimiter(20, 15 * 60_000);

/** The login page reads this `code` to explain the refusal. */
class TooManyAttempts extends CredentialsSignin {
  code = "too_many_attempts";
}

/** Checked when no user matches, so an unknown email takes as long as a wrong password. */
const NO_USER_HASH = "$2b$12$cUr143zY/BqrzmhU.uMgP.lI9hyH2ND5v1dA0Y7UL8Rbx9hVTFmtS";

/** Payload for unstable_update that logs out every other device (see jwt callback). */
export const ROTATE_SESSIONS = { rotate: true } as unknown as Parameters<
  typeof unstable_update
>[0];

export const { handlers, auth, signIn, signOut, unstable_update } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async jwt(params) {
      const token = await authConfig.callbacks.jwt(params);
      // "Log out other devices" (and password changes) call
      // unstable_update(ROTATE_SESSIONS): bump the user's sessionVersion and carry
      // this device over to the new value. The bump is conditional on this token
      // still being current, so a revoked cookie posting to /api/auth/session
      // can't promote itself back in; any other update leaves sv untouched.
      const data = params.session as { rotate?: unknown } | undefined;
      if (params.trigger === "update" && data?.rotate === true && token.sub) {
        const current = typeof token.sv === "number" ? token.sv : 0;
        const { count } = await prisma.user.updateMany({
          where: { id: token.sub, sessionVersion: current },
          data: { sessionVersion: { increment: 1 } },
        });
        if (count === 1) token.sv = current + 1;
      }
      return token;
    },
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        // Stored emails are always lower case.
        const email =
          typeof credentials?.email === "string"
            ? credentials.email.trim().toLowerCase().slice(0, 320)
            : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!email || !password) return null;

        if (loginLimiter.hit(email)) throw new TooManyAttempts();

        const user = await prisma.user.findUnique({ where: { email } });
        const valid = await bcrypt.compare(password, user?.passwordHash ?? NO_USER_HASH);
        if (!user || !valid) return null;
        loginLimiter.clear(email);

        return {
          id: user.id,
          email: user.email,
          role: user.role,
          sessionVersion: user.sessionVersion,
        };
      },
    }),
  ],
});
