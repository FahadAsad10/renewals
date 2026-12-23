"""DynamoDB access. One table, one partition per list.

PK            SK              what
LIST#<id>     META            email, key hash, created
LIST#<id>     ITEM#<item>     one thing that expires
GSI1PK = DUE#<yyyy-mm-dd> on items, so the daily job reads only what is due today.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
from datetime import UTC, date, datetime, timedelta

import boto3
from boto3.dynamodb.conditions import Key

from . import core

MAX_ITEMS = 50


def table():
    return boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def create_list(email: str | None) -> tuple[str, str]:
    list_id = secrets.token_urlsafe(9)
    key = secrets.token_urlsafe(24)
    item = {"PK": f"LIST#{list_id}", "SK": "META", "key_hash": _hash(key), "created": _now()}
    if email:
        item["email"] = email
    table().put_item(Item=item, ConditionExpression="attribute_not_exists(PK)")
    return list_id, key


def get_meta(list_id: str) -> dict | None:
    return table().get_item(Key={"PK": f"LIST#{list_id}", "SK": "META"}).get("Item")


def check_key(list_id: str, key: str | None) -> dict | None:
    """Return the list's META row if the key is right, else None."""
    if not key:
        return None
    meta = get_meta(list_id)
    if not meta or not hmac.compare_digest(meta["key_hash"], _hash(key)):
        return None
    return meta


def set_email(list_id: str, email: str | None) -> None:
    if email:
        table().update_item(
            Key={"PK": f"LIST#{list_id}", "SK": "META"},
            UpdateExpression="SET email = :e",
            ExpressionAttributeValues={":e": email},
        )
    else:
        table().update_item(
            Key={"PK": f"LIST#{list_id}", "SK": "META"}, UpdateExpression="REMOVE email"
        )


def list_items(list_id: str) -> list[dict]:
    res = table().query(
        KeyConditionExpression=Key("PK").eq(f"LIST#{list_id}") & Key("SK").begins_with("ITEM#")
    )
    return [_public(i) for i in res["Items"]]


def _public(row: dict) -> dict:
    return {
        "item_id": row["SK"].removeprefix("ITEM#"),
        "title": row["title"],
        "kind": row["kind"],
        "expires_on": row["expires_on"],
        "lead_days": [int(d) for d in row["lead_days"]],
        "notes": row.get("notes", ""),
        "next_reminder": row.get("next_reminder"),
    }


def _row(list_id: str, item_id: str, item: core.Item, today: date) -> dict:
    row = {
        "PK": f"LIST#{list_id}",
        "SK": f"ITEM#{item_id}",
        "title": item.title,
        "kind": item.kind,
        "expires_on": item.expires_on.isoformat(),
        "lead_days": list(item.lead_days),
        "notes": item.notes,
        "updated": _now(),
    }
    nxt = core.next_reminder(item.expires_on, item.lead_days, today)
    if nxt:
        row["next_reminder"] = nxt.isoformat()
        row["GSI1PK"] = f"DUE#{nxt.isoformat()}"
        row["GSI1SK"] = f"{list_id}#{item_id}"
    return row


def count_items(list_id: str) -> int:
    res = table().query(
        KeyConditionExpression=Key("PK").eq(f"LIST#{list_id}") & Key("SK").begins_with("ITEM#"),
        Select="COUNT",
    )
    return res["Count"]


def put_item(list_id: str, item: core.Item, today: date, item_id: str | None = None) -> dict:
    new = item_id is None
    if new:
        if count_items(list_id) >= MAX_ITEMS:
            raise core.Invalid(f"A list can hold {MAX_ITEMS} things")
        item_id = secrets.token_urlsafe(6)
    row = _row(list_id, item_id, item, today)
    kwargs = {}
    if not new:
        kwargs["ConditionExpression"] = "attribute_exists(SK)"
    table().put_item(Item=row, **kwargs)
    return _public(row)


def delete_item(list_id: str, item_id: str) -> None:
    table().delete_item(Key={"PK": f"LIST#{list_id}", "SK": f"ITEM#{item_id}"})


def delete_list(list_id: str) -> None:
    t = table()
    res = t.query(KeyConditionExpression=Key("PK").eq(f"LIST#{list_id}"))
    with t.batch_writer() as batch:
        for row in res["Items"]:
            batch.delete_item(Key={"PK": row["PK"], "SK": row["SK"]})


def due_on(day: date) -> list[dict]:
    """Items whose next reminder is this day. Returns raw rows (they hold the list id)."""
    rows, kwargs = [], {}
    while True:
        res = table().query(
            IndexName="GSI1",
            KeyConditionExpression=Key("GSI1PK").eq(f"DUE#{day.isoformat()}"),
            **kwargs,
        )
        rows += res["Items"]
        if "LastEvaluatedKey" not in res:
            return rows
        kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]


def advance(row: dict, today: date) -> None:
    """After a reminder went out, point the item at its next reminder (or none)."""
    expires = date.fromisoformat(row["expires_on"])
    leads = [int(d) for d in row["lead_days"]]
    nxt = core.next_reminder(expires, leads, today + timedelta(days=1))
    key = {"PK": row["PK"], "SK": row["SK"]}
    if nxt:
        table().update_item(
            Key=key,
            UpdateExpression="SET next_reminder = :n, GSI1PK = :p",
            ExpressionAttributeValues={":n": nxt.isoformat(), ":p": f"DUE#{nxt.isoformat()}"},
        )
    else:
        table().update_item(Key=key, UpdateExpression="REMOVE next_reminder, GSI1PK, GSI1SK")
