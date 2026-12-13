/**
 * Small local-date helpers shared by the plan routes and pages.
 * "Date" means a calendar day (YYYY-MM-DD), never a timestamp.
 */

export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Format a Date as "YYYY-MM-DD" in the server's local time. */
export function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Parse "YYYY-MM-DD" into a Date at local midnight. */
export function fromISODate(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1);
}

/** Add n days to a "YYYY-MM-DD" string (handles month/year rollover). */
export function addDays(iso: string, days: number): string {
  const date = fromISODate(iso);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

/**
 * Format a meal time from the database ("08:00:00" or "08:00") for display as
 * "8:00 AM" / "8:30 PM". Returns "" for null/undefined.
 */
export function formatMealTime(value: string | null | undefined): string {
  if (!value) return "";
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return value;
  const hours = Number(match[1]);
  if (hours > 23) return value;
  const minutes = match[2];
  const ampm = hours < 12 ? "AM" : "PM";
  const display12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${display12}:${minutes} ${ampm}`;
}

/** The meal slot a "log now" flow should default to, given the local hour. */
export function defaultSlotForNow(hour: number): "breakfast" | "snack_am" | "lunch" | "snack_pm" | "dinner" {
  if (hour < 11) return "breakfast";
  if (hour < 13) return "snack_am";
  if (hour < 16) return "lunch";
  if (hour < 19) return "snack_pm";
  return "dinner";
}
