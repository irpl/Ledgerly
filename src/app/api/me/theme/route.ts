// Remember this device's colour theme in a cookie. Set here rather than with
// document.cookie because Safari expires script-set cookies after 7 days.
import { NextResponse } from "next/server";
import { userRoute } from "@/lib/api";
import { THEME_COOKIE } from "@/lib/themes";
import { themeInput } from "@/lib/validation";

export const PUT = userRoute(async ({ body }) => {
  const { theme } = await body(themeInput);
  const response = NextResponse.json({ theme });
  response.cookies.set(THEME_COOKIE, theme, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 400 * 24 * 60 * 60, // the longest browsers allow
  });
  return response;
});
