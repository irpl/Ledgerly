/**
 * Where to go after signing in. `callbackUrl` comes from the address bar, so
 * anything that isn't a page on this site falls back to the dashboard.
 */
export function safeCallbackUrl(callbackUrl: string | null, origin: string): string {
  if (!callbackUrl || !URL.canParse(callbackUrl, origin)) return "/";
  const target = new URL(callbackUrl, origin);
  // The full URL, not just its path: "//evil.example" is a path that leaves the site.
  return target.origin === origin ? target.href : "/";
}
