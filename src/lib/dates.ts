// Client-safe date helpers. A transaction's `occurredAt` is an instant; people
// read and type it as a local date and time. The browser converts between the
// two, and the server runs with TZ=America/Jamaica (see Dockerfile) so pages it
// renders show the same local dates as the browser.

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar date, "YYYY-MM-DD". */
export function localDate(value: Date | string = new Date()): string {
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local wall-clock time, "HH:mm". */
export function localTime(value: Date | string = new Date()): string {
  const d = new Date(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * An instant in local time with its offset, "2026-11-30T20:15:00-05:00", for what leaves
 * the app (CSV, MCP): it starts with the day the app shows, which UTC's may not.
 */
export function localISO(value: Date | string): string {
  const d = new Date(value);
  const offset = -d.getTimezoneOffset();
  const [hours, minutes] = [Math.floor(Math.abs(offset) / 60), Math.abs(offset) % 60];
  const zone = `${offset < 0 ? "-" : "+"}${pad(hours)}:${pad(minutes)}`;
  return `${localDate(d)}T${localTime(d)}:${pad(d.getSeconds())}${zone}`;
}

/**
 * A local date + time from form inputs → an ISO instant with the offset
 * resolved. Sending the bare "YYYY-MM-DDTHH:mm" would let the server read it
 * in its own time zone instead of the user's.
 */
export function localInputsToISO(date: string, time: string): string {
  return new Date(`${date}T${time}:00`).toISOString();
}

/**
 * Local midnight at the start of a "YYYY-MM-DD" date, `addDays` later (1 gives
 * the exclusive end of that day). Null when it isn't a real date.
 */
export function localDayStart(date: string, addDays = 0): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  if (localDate(new Date(year, month, day)) !== date) return null;
  return new Date(year, month, day + addDays);
}
