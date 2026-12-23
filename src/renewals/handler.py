"""HTTP API entry point (API Gateway HTTP API, payload format 2.0)."""

from __future__ import annotations

import base64
import json
import logging
import os
import re
from datetime import UTC, date, datetime

from botocore.exceptions import ClientError

from . import core, mailer, store, web

log = logging.getLogger()
log.setLevel(logging.INFO)

ROUTES: list[tuple[str, re.Pattern, str]] = []


def route(method: str, pattern: str):
    def wrap(fn):
        ROUTES.append((method, re.compile(f"^{pattern}$"), fn.__name__))
        return fn

    return wrap


def today() -> date:
    return datetime.now(UTC).date()


def reply(status: int, body, headers: dict | None = None) -> dict:
    h = {"content-type": "application/json", "cache-control": "no-store"}
    h.update(headers or {})
    return {"statusCode": status, "headers": h, "body": json.dumps(body)}


def error(status: int, message: str) -> dict:
    return reply(status, {"error": message})


class Request:
    def __init__(self, event: dict):
        self.method = event["requestContext"]["http"]["method"]
        self.path = event.get("rawPath", "/")
        self.headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
        self.query = event.get("queryStringParameters") or {}
        raw = event.get("body") or ""
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw).decode()
        self.raw = raw

    def json(self) -> dict:
        if not self.raw:
            return {}
        try:
            data = json.loads(self.raw)
        except json.JSONDecodeError as exc:
            raise core.Invalid("Body must be JSON") from exc
        if not isinstance(data, dict):
            raise core.Invalid("Body must be a JSON object")
        return data

    def key(self) -> str | None:
        auth = self.headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return self.query.get("key")


def app_url(req: Request) -> str:
    return os.environ.get("APP_URL") or f"https://{req.headers.get('host', '')}"


def lambda_handler(event, _context):
    req = Request(event)
    for method, pattern, name in ROUTES:
        m = pattern.match(req.path)
        if m and method == req.method:
            try:
                return globals()[name](req, *m.groups())
            except core.Invalid as exc:
                return error(400, str(exc))
            except Exception:
                log.exception("unhandled error on %s %s", req.method, req.path)
                return error(500, "Something broke on our side. Try again in a minute.")
    if req.method == "GET" and not req.path.startswith("/api/"):
        page = web.serve(req.path)
        if page:
            return page
    return error(404, "Not found")


def _authed(req: Request, list_id: str) -> dict:
    meta = store.check_key(list_id, req.key())
    if not meta:
        raise PermissionError
    return meta


def guarded(fn):
    def inner(req, list_id, *rest):
        try:
            meta = _authed(req, list_id)
        except PermissionError:
            return error(403, "This link is wrong or the list was deleted")
        return fn(req, meta, list_id, *rest)

    inner.__name__ = fn.__name__
    return inner


@route("GET", r"/api/kinds")
def kinds(_req):
    return reply(200, core.KINDS, {"cache-control": "public, max-age=3600"})


@route("POST", r"/api/lists")
def create_list(req):
    body = req.json()
    email = (body.get("email") or "").strip().lower() or None
    if email and not mailer.valid_email(email):
        raise core.Invalid("That email address doesn't look right")
    list_id, key = store.create_list(email)
    email_state = mailer.ask_to_verify(email) if email else "none"
    return reply(201, {"list_id": list_id, "key": key, "email_state": email_state})


def _view(meta: dict, list_id: str) -> dict:
    t = today()
    items = store.list_items(list_id)
    for it in items:
        exp = date.fromisoformat(it["expires_on"])
        it["days_left"] = core.days_left(exp, t)
        it["status"] = core.status(exp, t)
    items.sort(key=lambda i: i["expires_on"])
    email = meta.get("email")
    return {
        "list_id": list_id,
        "email": email,
        "email_state": mailer.email_status(email) if email else "none",
        "today": t.isoformat(),
        "items": items,
    }


@route("GET", r"/api/lists/([\w-]+)")
@guarded
def get_list(_req, meta, list_id):
    return reply(200, _view(meta, list_id))


@route("PUT", r"/api/lists/([\w-]+)/email")
@guarded
def change_email(req, _meta, list_id):
    email = (req.json().get("email") or "").strip().lower() or None
    if email and not mailer.valid_email(email):
        raise core.Invalid("That email address doesn't look right")
    store.set_email(list_id, email)
    state = mailer.ask_to_verify(email) if email else "none"
    return reply(200, {"email": email, "email_state": state})


@route("DELETE", r"/api/lists/([\w-]+)")
@guarded
def delete_list(_req, _meta, list_id):
    store.delete_list(list_id)
    return reply(200, {"deleted": True})


@route("POST", r"/api/lists/([\w-]+)/items")
@guarded
def add_item(req, _meta, list_id):
    item = core.clean_item(req.json())
    return reply(201, store.put_item(list_id, item, today()))


@route("PUT", r"/api/lists/([\w-]+)/items/([\w-]+)")
@guarded
def edit_item(req, _meta, list_id, item_id):
    item = core.clean_item(req.json())
    try:
        return reply(200, store.put_item(list_id, item, today(), item_id))
    except ClientError as err:
        if err.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return error(404, "That item is gone")
        raise


@route("DELETE", r"/api/lists/([\w-]+)/items/([\w-]+)")
@guarded
def remove_item(_req, _meta, list_id, item_id):
    store.delete_item(list_id, item_id)
    return reply(200, {"deleted": True})


@route("GET", r"/api/lists/([\w-]+)/calendar\.ics")
@guarded
def calendar(_req, _meta, list_id):
    body = core.to_ics(store.list_items(list_id), list_id)
    return {
        "statusCode": 200,
        "headers": {"content-type": "text/calendar; charset=utf-8", "cache-control": "no-cache"},
        "body": body,
    }
