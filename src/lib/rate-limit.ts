// Fixed-window rate limiter, in memory.
// shortcut: counts live in one process, move them to Postgres if the app is ever scaled out.

export function createRateLimiter(max: number, windowMs: number) {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    /** Count one attempt for `key`; true when it is over the limit. */
    hit(key: string, now: number = Date.now()): boolean {
      // Attackers choose the keys, so drop finished windows before the map grows.
      if (windows.size > 1000) {
        for (const [k, w] of windows) if (now - w.start > windowMs) windows.delete(k);
      }
      const current = windows.get(key);
      if (!current || now - current.start > windowMs) {
        windows.set(key, { start: now, count: 1 });
        return max < 1;
      }
      current.count++;
      return current.count > max;
    },
    clear(key: string): void {
      windows.delete(key);
    },
  };
}
