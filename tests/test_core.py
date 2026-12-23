from datetime import date

import pytest

from renewals import core


def test_reminder_dates_include_expiry_day():
    got = core.reminder_dates(date(2027, 3, 31), [30, 7])
    assert got == [date(2027, 3, 1), date(2027, 3, 24), date(2027, 3, 31)]


def test_next_reminder_skips_past_dates():
    exp = date(2027, 3, 31)
    assert core.next_reminder(exp, [90, 30], date(2027, 1, 10)) == date(2027, 3, 1)
    assert core.next_reminder(exp, [90, 30], date(2027, 3, 2)) == exp
    assert core.next_reminder(exp, [90, 30], date(2027, 4, 1)) is None


def test_permesso_defaults_start_three_months_before():
    item = core.clean_item({"title": "My permesso", "kind": "permesso", "expires_on": "2027-06-30"})
    assert item.lead_days[0] == 90


def test_clean_item_rejects_bad_input():
    with pytest.raises(core.Invalid):
        core.clean_item({"title": "", "expires_on": "2027-01-01"})
    with pytest.raises(core.Invalid):
        core.clean_item({"title": "x", "expires_on": "31/01/2027"})
    with pytest.raises(core.Invalid):
        core.clean_item({"title": "x", "expires_on": "2027-01-01", "lead_days": [400]})
    with pytest.raises(core.Invalid):
        core.clean_item({"title": "x", "kind": "spaceship", "expires_on": "2027-01-01"})


def test_status_and_text():
    t = date(2027, 1, 1)
    assert core.status(date(2026, 12, 31), t) == "expired"
    assert core.status(date(2027, 1, 20), t) == "soon"
    assert core.status(date(2027, 5, 1), t) == "fine"
    text = core.reminder_text("Passport", date(2027, 1, 2), t)
    assert text.startswith("Passport expires tomorrow")
    assert "in 30 days" in core.reminder_text("Car insurance", date(2027, 1, 31), t)


def test_ics_has_one_event_per_item_with_alarms():
    ics = core.to_ics(
        [{"item_id": "a", "title": "Rent, flat", "expires_on": "2027-02-01", "lead_days": [7, 1]}],
        "L1",
    )
    assert ics.count("BEGIN:VEVENT") == 1
    assert "DTSTART;VALUE=DATE:20270201" in ics
    assert "TRIGGER:-P7D" in ics and "TRIGGER:-P1D" in ics
    assert "Rent\\, flat" in ics
    assert ics.endswith("END:VCALENDAR\r\n")
