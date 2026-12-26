import { describe, it, expect } from "vitest";
import { createRateLimiter } from "@/lib/rate-limit";
import { safeCallbackUrl } from "@/lib/callback-url";
import { csvEscape } from "@/lib/csv";

describe("createRateLimiter", () => {
  it("refuses past the limit, per key, until the window ends", () => {
    const limiter = createRateLimiter(2, 1000);
    expect([0, 1, 2].map((t) => limiter.hit("a", t))).toEqual([false, false, true]);
    expect(limiter.hit("b", 3)).toBe(false);
    expect(limiter.hit("a", 1000)).toBe(true);
    expect(limiter.hit("a", 1001)).toBe(false);
  });

  it("starts over once cleared", () => {
    const limiter = createRateLimiter(1, 1000);
    limiter.hit("a", 0);
    limiter.clear("a");
    expect(limiter.hit("a", 1)).toBe(false);
  });
});

describe("safeCallbackUrl", () => {
  const origin = "https://ledger.example";
  it("keeps pages on this site, query included", () => {
    expect(safeCallbackUrl("/transactions?page=2", origin)).toBe(`${origin}/transactions?page=2`);
    expect(safeCallbackUrl(`${origin}/budget`, origin)).toBe(`${origin}/budget`);
  });

  it.each([
    null,
    "",
    "https://evil.example/login",
    "//evil.example",
    "\\\\evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "http://",
  ])("sends %j to the dashboard", (url) => {
    expect(safeCallbackUrl(url, origin)).toBe("/");
  });

  it("never hands back a bare // path", () => {
    expect(safeCallbackUrl("/.//evil.example", origin)).toBe(`${origin}//evil.example`);
  });
});

describe("csvEscape", () => {
  it("defuses formulas but leaves numbers alone", () => {
    expect(csvEscape("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvEscape("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvEscape("-2+3")).toBe("'-2+3");
    expect(csvEscape("-4512.35")).toBe("-4512.35");
    expect(csvEscape("Hi-Lo")).toBe("Hi-Lo");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvEscape('a "b", c')).toBe('"a ""b"", c"');
    expect(csvEscape(null)).toBe("");
  });
});
