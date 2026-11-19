import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { authConfig } from "@/lib/auth.config";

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
        const email = typeof credentials?.email === "string" ? credentials.email : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!email || !password) return null;

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user) return null;

        const valid = await bcrypt.compare(password, user.passwordHash);
        if (!valid) return null;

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
