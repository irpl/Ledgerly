// Colour themes. The palettes are the [data-theme] blocks in globals.css; `background`
// repeats each one's --background for the browser chrome (tests/unit/themes.test.ts
// keeps the two in step).
export const THEMES = {
  default: { label: "Default", background: "#0f172a" },
  bisexual: { label: "Bisexual", background: "#17102e" },
  pink: { label: "Pink", background: "#260d1b" },
  monokai: { label: "Monokai Studio", background: "#272822" },
} as const;

export type ThemeId = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as ThemeId[];

export const THEME_COOKIE = "theme";

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && Object.hasOwn(THEMES, value);
}
