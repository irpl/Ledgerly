"use client";

import { useSyncExternalStore } from "react";
import { DATE, Field, TextArea } from "@/components/fields";
import type { useForm } from "@/components/use-form";
import { localDate, localInputsToISO, localTime } from "@/lib/dates";

/** What the transaction and transfer forms have in common. */
type Entry = { date: string; time: string; description: string; notes: string };

type Saved = { occurredAt: string; description: string | null; notes: string | null };

export const entryValues = (saved?: Saved): Entry => ({
  date: localDate(saved?.occurredAt),
  time: localTime(saved?.occurredAt),
  description: saved?.description ?? "",
  notes: saved?.notes ?? "",
});

export const entryBody = ({ date, time, description, notes }: Entry) => ({
  occurredAt: localInputsToISO(date, time),
  description: description || null,
  notes: notes || null,
});

type Bind = { bind: (key: keyof Entry) => ReturnType<ReturnType<typeof useForm>["bind"]> };

const never = () => () => {};

/**
 * The server renders these in its own time zone, and React doesn't correct an
 * input's value while hydrating. The key makes them anew in the browser, so
 * what is shown is what gets saved.
 */
export function DateTimeFields({ bind }: Bind) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return (
    <div key={String(inBrowser)} className="grid grid-cols-2 gap-4">
      <Field label="Date" {...DATE} required suppressHydrationWarning {...bind("date")} />
      <Field label="Time" type="time" required suppressHydrationWarning {...bind("time")} />
    </div>
  );
}

export function NoteFields({ bind, placeholder }: Bind & { placeholder: string }) {
  return (
    <>
      <Field label="Description" placeholder={placeholder} {...bind("description")} />
      <TextArea
        label="Notes"
        className="min-h-20"
        placeholder="Anything extra…"
        {...bind("notes")}
      />
    </>
  );
}
