export type SendResult<T> =
  | { data: T; error: null }
  /** `field` is the one the server refused, when it named one. */
  | { data: null; error: string; field?: string };

/** Shown on the form that failed to save, so what was typed is still there. */
export const SIGNED_OUT = "You're signed out. Sign in again in another tab, then retry here.";
export const UNREACHABLE = "That didn't work. Check your connection and try again.";

/** Browser-side: send a request; returns the response body, or the error to show. */
export async function send<T = unknown>(
  url: string,
  method: string,
  body?: unknown,
  /** Shown when the server refuses without saying why. */
  fallback = UNREACHABLE
): Promise<SendResult<T>> {
  const json = { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const res = await fetch(url, { method, ...(body !== undefined && json) }).catch(() => null);
  if (!res) return { data: null, error: UNREACHABLE };
  const data = await res.json().catch(() => null);
  if (res.ok) return { data: data ?? {}, error: null };
  return { data: null, error: data?.error ?? fallback, field: data?.issues?.[0]?.field };
}
