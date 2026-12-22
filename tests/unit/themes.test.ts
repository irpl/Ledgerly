import { readFileSync } from "fs";
import { describe, it, expect } from "vitest";
import { THEMES, isThemeId } from "@/lib/themes";

const css = readFileSync("src/app/globals.css", "utf8");

describe("themes", () => {
  it.each(Object.entries(THEMES))("%s has a matching palette in globals.css", (id, theme) => {
    const block = css.split(`[data-theme="${id}"] {`)[1]?.split("}")[0];
    expect(block).toContain(`--background: ${theme.background};`);
  });

  it("rejects anything that is not a theme", () => {
    expect(isThemeId("pink")).toBe(true);
    for (const bad of ["neon", "constructor", "", undefined, null, 1]) {
      expect(isThemeId(bad)).toBe(false);
    }
  });
});
