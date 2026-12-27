"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { send, UNREACHABLE, type SendResult } from "@/lib/send";

/**
 * Close an inline form, then put the keyboard back on the button that opened it: the one
 * with this `data-opens`. A row may have two of them, for wide and narrow screens.
 */
export function closeForm(opener: string, close: () => void) {
  flushSync(close);
  if (document.activeElement !== document.body) return;
  const buttons = document.querySelectorAll<HTMLElement>(`[data-opens="${CSS.escape(opener)}"]`);
  [...buttons].find((button) => button.offsetParent)?.focus();
}

type SendOptions = {
  /** Page to open when it worked. */
  to?: string;
  /** Reload the page's data when it worked. */
  refresh?: boolean;
  /** Show errors in a dialog, for buttons with no room for a message. */
  alert?: boolean;
};

/**
 * The state around a request: `busy` while it runs, then `done`, or the `error` to show
 * (`errorField` is the field it is about, when the server named one).
 * `run` and `attempt` return the response body, or null when the request failed.
 */
export function useSend({ to, refresh = true, alert = false }: SendOptions = {}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // Known at once, where `busy` lets a double click through before the button is disabled.
  const running = useRef(false);
  // Counts the changes, so a form edited while it is saving doesn't say "Saved.".
  const changes = useRef(0);
  // Someone who left the page while it was saving isn't sent to `to`.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<string>();

  function fail(message: string | null) {
    changes.current++;
    setDone(false);
    setError(message);
    setErrorField(undefined);
  }

  async function attempt<T>(request: () => Promise<SendResult<T>>): Promise<T | null> {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    fail(null);
    const sent = changes.current;
    const result = await request().catch(
      (): SendResult<T> => ({ data: null, error: UNREACHABLE })
    );
    // Once saved, it stays busy while the next page loads.
    if (!to || result.error !== null) {
      running.current = false;
      setBusy(false);
    }
    if (result.error !== null) {
      if (alert) window.alert(result.error);
      else setError(result.error);
      setErrorField(result.field);
      return null;
    }
    setDone(changes.current === sent);
    if (to && !left.current) router.push(to);
    if (refresh) router.refresh();
    return result.data;
  }

  const run = <T = unknown>(...request: Parameters<typeof send>) =>
    attempt(() => send<T>(...request));

  /** Create a record at `url`, or change the one with this `id`. */
  const save = (url: string, id: string | undefined, body: unknown) =>
    run(id ? `${url}/${id}` : url, id ? "PATCH" : "POST", body, "Couldn't save that. Try again.");

  function confirmDelete(url: string, question: string, fallback?: string) {
    if (window.confirm(question)) void run(url, "DELETE", undefined, fallback);
  }

  /** Leave without saving: to the page before, or to `to` in a new tab, which has none. */
  const cancel = () => (window.history.length > 1 ? router.back() : router.push(to ?? "/"));

  return { busy, done, error, errorField, fail, attempt, run, save, confirmDelete, cancel };
}

/**
 * A form's typed text and its request. `bind("name")` gives a field its id
 * ("prefix-name"), value and onChange. Nothing typed is lost when a save fails.
 */
export function useForm<T extends Record<string, string>>(
  prefix: string,
  initial: T,
  options?: SendOptions
) {
  const [values, setValues] = useState(initial);
  const request = useSend(options);
  function set(changes: Partial<T>) {
    setValues((v) => ({ ...v, ...changes }));
    // "Saved." and the last error are about what was there before.
    request.fail(null);
  }
  const bind = (key: keyof T & string) => ({
    id: [prefix, key].filter(Boolean).join("-"),
    value: values[key],
    onChange: (e: { target: { value: string } }) =>
      set({ [key]: e.target.value } as unknown as Partial<T>),
  });
  return { values, set, bind, reset: () => setValues(initial), ...request };
}
