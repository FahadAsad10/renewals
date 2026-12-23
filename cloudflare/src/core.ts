// Date logic for reminders. A straight port of src/renewals/core.py.
import { addDays, daysBetween, isDay } from "./dates";
import { invalid, type Body } from "./http";

export const KINDS: Record<string, { label: string; lead_days: number[] }> = {
  permesso: { label: "Permesso di soggiorno", lead_days: [90, 60, 30, 7] },
  passport: { label: "Passport", lead_days: [180, 90, 30] },
  id_card: { label: "ID card", lead_days: [90, 30] },
  licence: { label: "Driving licence", lead_days: [90, 30] },
  insurance: { label: "Insurance", lead_days: [30, 7, 1] },
  health_card: { label: "Health card", lead_days: [60, 14] },
  car_check: { label: "Car tax or MOT check", lead_days: [30, 7] },
  rent: { label: "Rent contract", lead_days: [180, 90, 30] },
  subscription: { label: "Subscription or free trial", lead_days: [7, 1] },
  other: { label: "Something else", lead_days: [30, 7] },
};

const MAX_LEAD = 365;

export interface Item {
  title: string;
  kind: string;
  expires_on: string;
  lead_days: number[];
  notes: string;
}

export function cleanItem(body: Body): Item {
  const title = String(body.title ?? "").trim();
  if (!title) throw invalid("Give it a name, for example 'My permesso'");
  if (title.length > 80) throw invalid("Keep the name under 80 characters");
  const kind = typeof body.kind === "string" && body.kind ? body.kind : "other";
  if (!(kind in KINDS)) throw invalid(`Unknown kind '${kind}'`);
  if (!isDay(body.expires_on)) throw invalid("expires_on must be a date like 2027-03-31");
  const raw = Array.isArray(body.lead_days) && body.lead_days.length ? body.lead_days : KINDS[kind].lead_days;
  const nums = raw.map((d) => Number(d));
  if (nums.some((d) => !Number.isInteger(d))) throw invalid("lead_days must be a list of whole numbers");
  const leads = [...new Set(nums)].sort((a, b) => b - a);
  if (!leads.length || leads.length > 6 || leads.some((d) => d < 0 || d > MAX_LEAD)) {
    throw invalid("Pick between 1 and 6 reminders, each 0 to 365 days before");
  }
  const notes = String(body.notes ?? "").trim();
  if (notes.length > 500) throw invalid("Keep notes under 500 characters");
  return { title, kind, expires_on: body.expires_on, lead_days: leads, notes };
}

/** Every day a reminder should go out, oldest first. Expiry day is always included. */
export function reminderDates(expiresOn: string, leadDays: number[]): string[] {
  const days = new Set(leadDays.map((d) => addDays(expiresOn, -d)));
  days.add(expiresOn);
  return [...days].sort();
}

/** The first reminder on or after today, or null once the thing has expired. */
export function nextReminder(expiresOn: string, leadDays: number[], today: string): string | null {
  return reminderDates(expiresOn, leadDays).find((d) => d >= today) ?? null;
}

export function status(expiresOn: string, today: string): "expired" | "soon" | "fine" {
  const left = daysBetween(today, expiresOn);
  if (left < 0) return "expired";
  if (left <= 30) return "soon";
  return "fine";
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function reminderText(title: string, expiresOn: string, today: string): string {
  const left = daysBetween(today, expiresOn);
  const [y, m, d] = expiresOn.split("-").map(Number);
  const when = `${d} ${MONTHS[m - 1]} ${y}`;
  if (left === 0) return `${title} expires today (${when}).`;
  if (left === 1) return `${title} expires tomorrow (${when}).`;
  return `${title} expires in ${left} days, on ${when}.`;
}

const icsEscape = (t: string) =>
  t.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

export interface PublicItem extends Item {
  item_id: string;
  next_reminder: string | null;
}

/** An iCalendar feed: one all-day event on each expiry date, with alarms at the lead days. */
export function toIcs(items: PublicItem[], listId: string): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//renewals//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Renewals"];
  for (const it of items) {
    const start = it.expires_on.replace(/-/g, "");
    const end = addDays(it.expires_on, 1).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${it.item_id}@${listId}.renewals`,
      `DTSTAMP:${start}T000000Z`,
      `DTSTART;VALUE=DATE:${start}`,
      `DTEND;VALUE=DATE:${end}`,
      `SUMMARY:${icsEscape(`${it.title} expires`)}`,
    );
    if (it.notes) lines.push(`DESCRIPTION:${icsEscape(it.notes)}`);
    for (const d of [...new Set(it.lead_days)].sort((a, b) => a - b)) {
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(it.title)}`, d ? `TRIGGER:-P${d}D` : "TRIGGER:PT9H", "END:VALARM");
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
