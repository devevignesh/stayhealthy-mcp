/** Calendar days are YYYY-MM-DD strings in the computer's local time zone. */
export interface DateRange {
  from: string;
  /** Included in the range. */
  to: string;
}

const pad = (value: number) => String(value).padStart(2, "0");

export function formatDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
}

export function dateParts(date: string) {
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  return { year, month, day };
}

export function localDate(instant: Date): string {
  return formatDate(
    instant.getFullYear(),
    instant.getMonth() + 1,
    instant.getDate(),
  );
}

export function addDays(date: string, days: number): string {
  const { year, month, day } = dateParts(date);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

/** The local midnight that ends the day. Days can last 23 or 25 hours. */
export function endOfLocalDay(date: string): Date {
  const { year, month, day } = dateParts(date);
  return new Date(year, month - 1, day + 1);
}

/** The given number of days, ending today. */
export function lastDays(days: number, now: Date): DateRange {
  const to = localDate(now);
  return { from: addDays(to, 1 - days), to };
}

export function datesIn({ from, to }: DateRange): string[] {
  const dates: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}

export function splitRange({ from, to }: DateRange, maxDays: number) {
  const parts: DateRange[] = [];
  for (let start = from; start <= to; start = addDays(start, maxDays)) {
    const end = addDays(start, maxDays - 1);
    parts.push({ from: start, to: end < to ? end : to });
  }
  return parts;
}
