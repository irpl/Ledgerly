/** One CSV cell. */
export function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  // Emails, vendors and descriptions hold text other people wrote. A leading
  // quote stops a spreadsheet from running it as a formula; numbers stay numbers.
  const raw = String(value);
  const s = /^[=+\-@\t\r]/.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
