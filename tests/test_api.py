import json

from renewals import handler


def call(method, path, body=None, key=None, query=None):
    headers = {"host": "abc.execute-api.eu-south-1.amazonaws.com"}
    if key:
        headers["authorization"] = f"Bearer {key}"
    event = {
        "requestContext": {"http": {"method": method}},
        "rawPath": path,
        "headers": headers,
        "queryStringParameters": query,
        "body": json.dumps(body) if body is not None else None,
    }
    res = handler.lambda_handler(event, None)
    ctype = res["headers"]["content-type"]
    return res["statusCode"], json.loads(res["body"]) if "json" in ctype else res["body"]


def new_list(email=None):
    status, body = call("POST", "/api/lists", {"email": email} if email else {})
    assert status == 201
    return body["list_id"], body["key"]


def test_full_flow(aws):
    list_id, key = new_list("me@example.com")
    status, item = call(
        "POST",
        f"/api/lists/{list_id}/items",
        {"title": "Permesso", "kind": "permesso", "expires_on": "2099-06-30"},
        key,
    )
    assert status == 201 and item["lead_days"] == [90, 60, 30, 7]

    status, view = call("GET", f"/api/lists/{list_id}", key=key)
    assert status == 200
    assert view["email"] == "me@example.com"
    assert view["email_state"] == "pending"  # SES sent its verification link
    assert [i["title"] for i in view["items"]] == ["Permesso"]
    assert view["items"][0]["status"] == "fine"

    status, _ = call(
        "PUT",
        f"/api/lists/{list_id}/items/{item['item_id']}",
        {"title": "Permesso (renewed)", "kind": "permesso", "expires_on": "2100-06-30"},
        key,
    )
    assert status == 200

    status, ics = call("GET", f"/api/lists/{list_id}/calendar.ics", query={"key": key})
    assert status == 200 and "Permesso (renewed) expires" in ics

    status, _ = call("DELETE", f"/api/lists/{list_id}/items/{item['item_id']}", key=key)
    assert status == 200
    assert call("GET", f"/api/lists/{list_id}", key=key)[1]["items"] == []


def test_wrong_key_is_refused(aws):
    list_id, _ = new_list()
    assert call("GET", f"/api/lists/{list_id}", key="nope")[0] == 403
    assert call("GET", f"/api/lists/{list_id}")[0] == 403
    assert call("GET", "/api/lists/doesnotexist", key="nope")[0] == 403


def test_bad_input_is_a_400_with_a_readable_message(aws):
    list_id, key = new_list()
    status, body = call("POST", f"/api/lists/{list_id}/items", {"title": "x"}, key)
    assert status == 400 and "date" in body["error"]
    status, body = call("POST", "/api/lists", {"email": "not-an-email"})
    assert status == 400


def test_editing_a_missing_item_is_404(aws):
    list_id, key = new_list()
    status, _ = call(
        "PUT",
        f"/api/lists/{list_id}/items/ghost",
        {"title": "x", "expires_on": "2099-01-01"},
        key,
    )
    assert status == 404


def test_delete_list_removes_everything(aws):
    list_id, key = new_list()
    call("POST", f"/api/lists/{list_id}/items", {"title": "a", "expires_on": "2099-01-01"}, key)
    assert call("DELETE", f"/api/lists/{list_id}", key=key)[0] == 200
    assert call("GET", f"/api/lists/{list_id}", key=key)[0] == 403


def test_serves_the_web_app_in_live_mode(aws):
    res = handler.lambda_handler(
        {"requestContext": {"http": {"method": "GET"}}, "rawPath": "/", "headers": {}}, None
    )
    assert res["statusCode"] == 200
    assert 'data-mode="live"' in res["body"]
    traversal = handler.lambda_handler(
        {"requestContext": {"http": {"method": "GET"}}, "rawPath": "/../handler.py"}, None
    )
    assert traversal["statusCode"] == 404
