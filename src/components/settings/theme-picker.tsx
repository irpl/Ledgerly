"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { THEMES, type ThemeId } from "@/lib/themes";

export function ThemePicker({ initialTheme }: { initialTheme: ThemeId }) {
  const router = useRouter();
  const [theme, setTheme] = useState(initialTheme);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(next: ThemeId) {
    const previous = theme;
    setTheme(next);
    setBusy(true);
    setError(null);
    const res = await fetch("/api/me/theme", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: next }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setTheme(previous);
      setError("Could not save theme.");
      return;
    }
    // The root layout reads the cookie and sets data-theme on <html>.
    router.refresh();
  }

  return (
    <fieldset className="card max-w-lg space-y-3" aria-busy={busy}>
      <legend className="sr-only">Colour theme</legend>
      <div className="grid grid-cols-2 gap-3">
        {(Object.keys(THEMES) as ThemeId[]).map((id) => (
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
                onChange={() => handleChange(id)}
                className="cursor-pointer accent-secondary"
              />
              {THEMES[id].label}
            </span>
          </label>
        ))}
      </div>
      <p className="text-xs text-muted">Applies to this device only.</p>
      {error && (
        <p role="alert" className="text-sm text-negative">
          {error}
        </p>
      )}
    </fieldset>
  );
}
