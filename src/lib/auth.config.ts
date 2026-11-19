import type { NextAuthConfig } from "next-auth";

// Edge/proxy-safe config: no database imports here. The credentials
// provider (which needs Prisma) is added in src/lib/auth.ts.
export const authConfig = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.sub = user.id;
      // Role travels in the JWT for UI hints only (e.g. showing the admin
      // settings section); admin APIs re-check the role in the database.
      if (user?.role) token.role = user.role;
      if (typeof user?.sessionVersion === "number") token.sv = user.sessionVersion;
      return token;
    },
    session({ session, token }) {
      if (token.sub && session.user) session.user.id = token.sub;
      session.sessionVersion = typeof token.sv === "number" ? token.sv : 0;
      if (session.user) {
        session.user.role = typeof token.role === "string" ? token.role : "user";
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
