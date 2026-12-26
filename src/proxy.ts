import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth.config";
import { SIGNED_OUT } from "@/lib/send";

const { auth } = NextAuth(authConfig);

export default auth((req) => {
  const isLoggedIn = !!req.auth;
  const isLoginPage = req.nextUrl.pathname.startsWith("/login");

  if (!isLoggedIn && !isLoginPage) {
    // A redirect would reach the page's fetch as a successful login page, and
    // the form would look saved.
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return Response.json({ error: SIGNED_OUT }, { status: 401 });
    }
    const loginUrl = new URL("/login", req.nextUrl);
    loginUrl.searchParams.set("callbackUrl", req.nextUrl.pathname + req.nextUrl.search);
    return Response.redirect(loginUrl);
  }
  if (isLoggedIn && isLoginPage) {
    return Response.redirect(new URL("/", req.nextUrl));
  }
});

export const config = {
  // Protect everything except auth routes, the inbound-email webhook
  // (secured by shared secret), the MCP endpoint (bearer tokens — it must
  // answer 401 to a client, not redirect it to an HTML login page), and
  // static assets.
  matcher: [
    "/((?!api/auth|api/inbound-email|api/mcp|_next/static|_next/image|favicon\\.ico|manifest\\.webmanifest|icons/|sw\\.js|offline).*)",
  ],
};
