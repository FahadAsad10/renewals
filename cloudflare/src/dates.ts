// Dates as plain "YYYY-MM-DD" strings, counted in UTC so no time zone shifts them.

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function toDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !ISO.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && toDay(d) === value;
}

export function addDays(day: string, n: number): string {
  return toDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY));
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}
