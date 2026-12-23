"""Email through Amazon SES.

A new AWS account starts in the SES sandbox, where mail only reaches addresses
that have been verified. So when someone adds their email we ask SES to send
them its verification link. Once they click it, reminders reach them.
Out of the sandbox (after AWS approves production access) this step is harmless.
"""

from __future__ import annotations

import html
import os
import re

import boto3
from botocore.exceptions import ClientError

EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[a-zA-Z]{2,24}$")


def valid_email(value: str) -> bool:
    return bool(EMAIL_RE.match(value))


def client():
    return boto3.client("sesv2")


def ask_to_verify(email: str) -> str:
    """Make sure SES knows this address. Returns 'verified', 'pending' or 'off'."""
    if not os.environ.get("SENDER"):
        return "off"
    ses = client()
    try:
        got = ses.get_email_identity(EmailIdentity=email)
        return "verified" if got.get("VerifiedForSendingStatus") else "pending"
    except ClientError as err:
        if err.response["Error"]["Code"] != "NotFoundException":
            raise
    ses.create_email_identity(EmailIdentity=email)
    return "pending"


def email_status(email: str) -> str:
    if not os.environ.get("SENDER"):
        return "off"
    try:
        got = client().get_email_identity(EmailIdentity=email)
    except ClientError:
        return "unknown"
    return "verified" if got.get("VerifiedForSendingStatus") else "pending"


def send_reminder(to: str, lines: list[str], app_url: str) -> None:
    sender = os.environ["SENDER"]
    text = "\n".join(lines) + f"\n\nYour list: {app_url}\n"
    items = "".join(f"<li>{html.escape(line)}</li>" for line in lines)
    body = (
        '<div style="font-family:Georgia,serif;color:#2a231b;max-width:520px">'
        f'<p style="font-size:17px">Hi, a quick nudge about what is coming up:</p><ul>{items}</ul>'
        f'<p><a href="{html.escape(app_url)}" style="color:#c4502a">Open your list</a></p>'
        '<p style="color:#857a69;font-size:13px">You get this because you added these dates to '
        "Renewals. Remove them from the list to stop the emails.</p></div>"
    )
    subject = lines[0] if len(lines) == 1 else f"{len(lines)} things to renew soon"
    client().send_email(
        FromEmailAddress=sender,
        Destination={"ToAddresses": [to]},
        Content={
            "Simple": {
                "Subject": {"Data": subject[:120]},
                "Body": {"Text": {"Data": text}, "Html": {"Data": body}},
            }
        },
    )
