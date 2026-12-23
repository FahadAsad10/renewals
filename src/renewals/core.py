"""Pure date logic. No AWS here, so it is easy to test."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

# How many days before expiry to remind, per kind of thing.
# The permesso lead times follow the usual advice to start the renewal
# up to three months before it runs out.
KINDS: dict[str, dict] = {
    "permesso": {"label": "Permesso di soggiorno", "lead_days": [90, 60, 30, 7]},
    "passport": {"label": "Passport", "lead_days": [180, 90, 30]},
    "id_card": {"label": "ID card", "lead_days": [90, 30]},
    "licence": {"label": "Driving licence", "lead_days": [90, 30]},
    "insurance": {"label": "Insurance", "lead_days": [30, 7, 1]},
    "health_card": {"label": "Health card", "lead_days": [60, 14]},
    "car_check": {"label": "Car tax or MOT check", "lead_days": [30, 7]},
    "rent": {"label": "Rent contract", "lead_days": [180, 90, 30]},
    "subscription": {"label": "Subscription or free trial", "lead_days": [7, 1]},
    "other": {"label": "Something else", "lead_days": [30, 7]},
}

MAX_LEAD = 365


class Invalid(ValueError):
    """Bad input from the user. The message is safe to show them."""


@dataclass(frozen=True)
class Item:
    title: str
    kind: str
    expires_on: date
    lead_days: tuple[int, ...]
    notes: str = ""


def parse_date(value: object) -> date:
    if not isinstance(value, str):
        raise Invalid("expires_on must be a date like 2027-03-31")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise Invalid("expires_on must be a date like 2027-03-31") from exc


def clean_item(body: dict) -> Item:
    """Check what the browser sent and fill in defaults."""
    title = str(body.get("title", "")).strip()
    if not title:
        raise Invalid("Give it a name, for example 'My permesso'")
    if len(title) > 80:
        raise Invalid("Keep the name under 80 characters")
    kind = body.get("kind") or "other"
    if kind not in KINDS:
        raise Invalid(f"Unknown kind '{kind}'")
    expires_on = parse_date(body.get("expires_on"))
    raw_leads = body.get("lead_days") or KINDS[kind]["lead_days"]
    try:
        leads = sorted({int(d) for d in raw_leads}, reverse=True)
    except (TypeError, ValueError) as exc:
        raise Invalid("lead_days must be a list of whole numbers") from exc
    if not leads or len(leads) > 6 or any(d < 0 or d > MAX_LEAD for d in leads):
        raise Invalid("Pick between 1 and 6 reminders, each 0 to 365 days before")
    notes = str(body.get("notes", "")).strip()
    if len(notes) > 500:
        raise Invalid("Keep notes under 500 characters")
    return Item(title, kind, expires_on, tuple(leads), notes)


def reminder_dates(expires_on: date, lead_days: tuple[int, ...] | list[int]) -> list[date]:
    """Every day a reminder should go out, oldest first. Expiry day is always included."""
    days = {expires_on - timedelta(days=int(d)) for d in lead_days}
    days.add(expires_on)
    return sorted(days)


def next_reminder(expires_on: date, lead_days, today: date) -> date | None:
    """The first reminder on or after today, or None once the thing has expired."""
    for day in reminder_dates(expires_on, lead_days):
        if day >= today:
            return day
    return None


def status(expires_on: date, today: date) -> str:
    left = (expires_on - today).days
    if left < 0:
        return "expired"
    if left <= 30:
        return "soon"
    return "fine"


def days_left(expires_on: date, today: date) -> int:
    return (expires_on - today).days


def reminder_text(title: str, expires_on: date, today: date) -> str:
    left = days_left(expires_on, today)
    when = f"{expires_on.day} {expires_on:%B %Y}"
    if left == 0:
        return f"{title} expires today ({when})."
    if left == 1:
        return f"{title} expires tomorrow ({when})."
    return f"{title} expires in {left} days, on {when}."


def ics_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def to_ics(items: list[dict], list_id: str) -> str:
    """An iCalendar feed: one all-day event on each expiry date, with alarms at the lead days."""
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//renewals//EN",
        "CALSCALE:GREGORIAN",
        "X-WR-CALNAME:Renewals",
    ]
    for it in items:
        start = date.fromisoformat(it["expires_on"])
        end = start + timedelta(days=1)
        lines += [
            "BEGIN:VEVENT",
            f"UID:{it['item_id']}@{list_id}.renewals",
            f"DTSTAMP:{start.strftime('%Y%m%d')}T000000Z",
            f"DTSTART;VALUE=DATE:{start.strftime('%Y%m%d')}",
            f"DTEND;VALUE=DATE:{end.strftime('%Y%m%d')}",
            f"SUMMARY:{ics_escape(it['title'] + ' expires')}",
        ]
        if it.get("notes"):
            lines.append(f"DESCRIPTION:{ics_escape(it['notes'])}")
        for d in sorted({int(x) for x in it["lead_days"]}):
            lines += [
                "BEGIN:VALARM",
                "ACTION:DISPLAY",
                f"DESCRIPTION:{ics_escape(it['title'])}",
                f"TRIGGER:-P{d}D" if d else "TRIGGER:PT9H",
                "END:VALARM",
            ]
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"
