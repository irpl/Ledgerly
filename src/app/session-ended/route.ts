import { NextResponse } from "next/server";
import { getUserId } from "@/lib/current-user";
import { signOut } from "@/lib/auth";

// Landing spot for a session that was revoked (or whose user is gone): clears
// the cookie and goes to /login. A still-valid session is sent home instead, so
// a link to this URL can't log anyone out.
export async function GET(req: Request) {
  if (await getUserId()) return NextResponse.redirect(new URL("/", req.url));
  await signOut({ redirectTo: "/login" });
}
