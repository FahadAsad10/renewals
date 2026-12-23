from datetime import date

import boto3

from renewals import core, reminders, store


def sent_emails():
    from moto.backends import get_backend

    backend = get_backend("ses")["123456789012"]["eu-south-1"]
    return backend.sent_messages


def verify(email):
    ses = boto3.client("sesv2")
    ses.create_email_identity(EmailIdentity=email)


def test_daily_run_emails_once_per_list_and_moves_to_next_reminder(aws):
    today = date(2027, 3, 1)
    verify("me@example.com")
    list_id, _ = store.create_list("me@example.com")
    # Due today (30 days before 31 March) and another due today (7 days before 8 March)
    a = store.put_item(
        list_id, core.Item("Permesso", "permesso", date(2027, 3, 31), (30, 7)), date(2027, 2, 1)
    )
    store.put_item(
        list_id, core.Item("Insurance", "insurance", date(2027, 3, 8), (7,)), date(2027, 2, 1)
    )
    # Not due yet
    store.put_item(list_id, core.Item("Passport", "passport", date(2028, 1, 1), (30,)), today)

    result = reminders.run(today)
    assert result == {"lists": 1, "emails_sent": 1, "skipped": 0}

    items = {i["title"]: i for i in store.list_items(list_id)}
    assert items["Permesso"]["next_reminder"] == "2027-03-24"
    assert items["Insurance"]["next_reminder"] == "2027-03-08"
    assert a["item_id"] in {i["item_id"] for i in store.list_items(list_id)}

    # Running again the same day sends nothing new
    assert reminders.run(today)["lists"] == 0


def test_missed_day_is_caught_up(aws):
    verify("me@example.com")
    list_id, _ = store.create_list("me@example.com")
    store.put_item(
        list_id, core.Item("Trial", "subscription", date(2027, 5, 10), (7,)), date(2027, 5, 1)
    )
    # due 3 May, scheduler was down, runs on 5 May
    assert reminders.run(date(2027, 5, 5))["emails_sent"] == 1


def test_list_without_email_is_skipped_but_advanced(aws):
    list_id, _ = store.create_list(None)
    store.put_item(list_id, core.Item("x", "other", date(2027, 5, 10), (0,)), date(2027, 5, 1))
    assert reminders.run(date(2027, 5, 10)) == {"lists": 1, "emails_sent": 0, "skipped": 1}
    assert store.list_items(list_id)[0]["next_reminder"] is None
