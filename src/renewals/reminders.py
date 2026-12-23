"""Runs once a day (EventBridge Scheduler). Sends one email per list with everything due."""

from __future__ import annotations

import logging
import os
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from . import core, mailer, store

log = logging.getLogger()
log.setLevel(logging.INFO)

CATCH_UP_DAYS = 3  # if a run is missed, the next one still sends what was due


def run(today: date) -> dict:
    by_list: dict[str, list[dict]] = defaultdict(list)
    for back in range(CATCH_UP_DAYS, -1, -1):
        for row in store.due_on(today - timedelta(days=back)):
            by_list[row["PK"].removeprefix("LIST#")].append(row)

    sent = skipped = 0
    app_url = os.environ.get("APP_URL", "")
    for list_id, rows in by_list.items():
        meta = store.get_meta(list_id)
        email = (meta or {}).get("email")
        lines = [
            core.reminder_text(r["title"], date.fromisoformat(r["expires_on"]), today)
            for r in sorted(rows, key=lambda r: r["expires_on"])
            if date.fromisoformat(r["expires_on"]) >= today
        ]
        if email and lines and os.environ.get("SENDER"):
            try:
                mailer.send_reminder(email, lines, app_url)
                sent += 1
            except Exception:
                # Usually an address that hasn't clicked the SES link yet. Keep going.
                log.exception("could not email list %s", list_id)
                skipped += 1
        else:
            skipped += 1
        for r in rows:
            store.advance(r, today)
    result = {"lists": len(by_list), "emails_sent": sent, "skipped": skipped}
    log.info("reminder run %s %s", today.isoformat(), result)
    return result


def lambda_handler(_event, _context):
    return run(datetime.now(UTC).date())
