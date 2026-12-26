"use client";

import { useState } from "react";
import { FormError } from "@/components/fields";
import { useSend } from "@/components/use-form";
import { THEMES, THEME_IDS, isThemeId, type ThemeId } from "@/lib/themes";

export function ThemePicker({ initial }: { initial?: string }) {
  const { busy, error, run } = useSend();
  const [theme, setTheme] = useState<ThemeId>(isThemeId(initial) ? initial : "default");

  async function choose(next: ThemeId) {
    setTheme(next);
    // Once saved, the root layout reads the cookie and sets data-theme on <html>.
    const saved = await run("/api/me/theme", "PUT", { theme: next }, "Could not save theme.");
    if (!saved) setTheme(theme);
  }

  return (
    <fieldset className="card max-w-lg space-y-3" aria-busy={busy}>
      <legend className="sr-only">Colour theme</legend>
      <div className="grid grid-cols-2 gap-3">
        {THEME_IDS.map((id) => (
          <label
            key={id}
            className="cursor-pointer rounded-lg border border-border-strong p-3 text-sm font-medium transition-colors duration-200 hover:bg-surface-raised has-checked:border-secondary has-focus-visible:ring-2 has-focus-visible:ring-secondary"
          >
            {/* data-theme scopes that theme's variables to its own preview. */}
            <span
              data-theme={id}
              className="mb-2 flex h-10 items-center gap-2 rounded-md border border-border-strong bg-background px-2"
              aria-hidden
            >
              <span className="h-4 w-4 rounded-full bg-accent" />
              <span className="h-4 w-4 rounded-full bg-secondary" />
              <span className="h-4 w-4 rounded-full bg-primary" />
            </span>
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name="theme"
                value={id}
                checked={theme === id}
                onChange={() => choose(id)}
                className="cursor-pointer accent-secondary"
              />
              {THEMES[id].label}
            </span>
          </label>
        ))}
      </div>
      <p className="text-xs text-muted">Applies to this device only.</p>
      <FormError error={error} />
    </fieldset>
  );
}
