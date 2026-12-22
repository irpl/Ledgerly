import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/current-user";
import { THEME_COOKIE, isThemeId } from "@/lib/themes";

/**
 * PUT /api/me/theme — remember this device's colour theme in a cookie. Set here
 * rather than with document.cookie because Safari expires script-set cookies
 * after 7 days.
 */
export async function PUT(req: NextRequest) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!isThemeId(body?.theme)) {
    return NextResponse.json({ error: "Unknown theme" }, { status: 400 });
  }

  const res = NextResponse.json({ theme: body.theme });
  res.cookies.set(THEME_COOKIE, body.theme, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 400 * 24 * 60 * 60, // the longest browsers allow
  });
  return res;
}
