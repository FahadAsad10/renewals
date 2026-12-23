import { describe, expect, it } from "vitest";
import { MAX_ITEMS } from "../src/store";
import { call, makeEnv } from "./helpers";

async function newList(env = makeEnv(), email?: string) {
  const r = await call(env, "POST", "/api/lists", { email });
  expect(r.status).toBe(201);
  return { env, id: r.body.list_id as string, key: r.body.key as string, created: r.body };
}

describe("api", () => {
  it("creates a list and adds, edits and deletes items", async () => {
    const { env, id, key } = await newList();
    const add = await call(env, "POST", `/api/lists/${id}/items`, { title: "Passport", kind: "passport", expires_on: "2027-12-31" }, key);
    expect(add.status).toBe(201);
    expect(add.body.next_reminder).toBe("2027-07-04");

    const edit = await call(env, "PUT", `/api/lists/${id}/items/${add.body.item_id}`, { title: "Passport", kind: "other", expires_on: "2027-02-01" }, key);
    expect(edit.status).toBe(200);
    expect(edit.body.lead_days).toEqual([30, 7]);

    const view = await call(env, "GET", `/api/lists/${id}`, undefined, key);
    expect(view.body.items).toHaveLength(1);
    expect(view.body.items[0]).toMatchObject({ days_left: 22, status: "soon" });
    expect(view.body.email_state).toBe("none");

    expect((await call(env, "DELETE", `/api/lists/${id}/items/${add.body.item_id}`, undefined, key)).status).toBe(200);
    expect((await call(env, "GET", `/api/lists/${id}`, undefined, key)).body.items).toHaveLength(0);
  });

  it("keeps lists private to whoever holds the key", async () => {
    const { env, id } = await newList();
    expect((await call(env, "GET", `/api/lists/${id}`)).status).toBe(403);
    expect((await call(env, "GET", `/api/lists/${id}`, undefined, "wrong")).status).toBe(403);
    const other = await newList(env);
    expect((await call(env, "GET", `/api/lists/${id}`, undefined, other.key)).status).toBe(403);
  });

  it("says when email is off on this server", async () => {
    const { created, env, id, key } = await newList(makeEnv(), "me@example.com");
    expect(created.email_state).toBe("off");
    const on = makeEnv({ BREVO_API_KEY: "k", MAIL_FROM: "from@example.com" });
    on.DB = env.DB;
    expect((await call(on, "GET", `/api/lists/${id}`, undefined, key)).body.email_state).toBe("on");
    expect((await call(env, "PUT", `/api/lists/${id}/email`, { email: "nope" }, key)).status).toBe(400);
  });

  it("returns 404 for an item that is gone and caps the list size", async () => {
    const { env, id, key } = await newList();
    const gone = await call(env, "PUT", `/api/lists/${id}/items/nothing`, { title: "x", expires_on: "2027-02-01" }, key);
    expect(gone.status).toBe(404);
    for (let i = 0; i < MAX_ITEMS; i++) {
      await call(env, "POST", `/api/lists/${id}/items`, { title: `t${i}`, expires_on: "2027-02-01" }, key);
    }
    const over = await call(env, "POST", `/api/lists/${id}/items`, { title: "one more", expires_on: "2027-02-01" }, key);
    expect(over.status).toBe(400);
    expect(over.body.error).toMatch(/50/);
  });

  it("serves a calendar feed with ?key=", async () => {
    const { env, id, key } = await newList();
    await call(env, "POST", `/api/lists/${id}/items`, { title: "Rent", kind: "rent", expires_on: "2027-09-01" }, key);
    const ics = await call(env, "GET", `/api/lists/${id}/calendar.ics?key=${key}`);
    expect(ics.status).toBe(200);
    expect(ics.body).toContain("SUMMARY:Rent expires");
  });

  it("deletes a whole list", async () => {
    const { env, id, key } = await newList();
    await call(env, "POST", `/api/lists/${id}/items`, { title: "x", expires_on: "2027-02-01" }, key);
    expect((await call(env, "DELETE", `/api/lists/${id}`, undefined, key)).status).toBe(200);
    expect((await call(env, "GET", `/api/lists/${id}`, undefined, key)).status).toBe(403);
  });

  it("answers bad JSON and unknown routes clearly", async () => {
    const env = makeEnv();
    const req = new Request("https://renewals.test/api/lists", { method: "POST", body: "{nope" });
    const { router } = await import("../src/index");
    expect((await router.handle(req, env))!.status).toBe(400);
    expect((await call(env, "GET", "/api/nothing")).status).toBe(404);
    expect((await call(env, "PATCH", "/api/lists")).status).toBe(405);
    expect(await router.handle(new Request("https://renewals.test/"), env)).toBeNull();
  });
});
