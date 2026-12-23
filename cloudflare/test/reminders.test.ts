import { afterEach, describe, expect, it, vi } from "vitest";
import { runReminders } from "../src/reminders";
import { call, makeEnv } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

describe("daily reminders", () => {
  it("emails each list once with what is due, then moves to the next reminder", async () => {
    const sent: any[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)), key: (init.headers as any)["api-key"] });
      return new Response("{}", { status: 201 });
    });
    const env = makeEnv({ BREVO_API_KEY: "secret", MAIL_FROM: "bot@example.com" });
    const now = new Date("2027-03-01T09:00:00Z");
    const list = (await call(env, "POST", "/api/lists", { email: "me@example.com" }, undefined, now)).body;
    const add = (title: string, expires_on: string) =>
      call(env, "POST", `/api/lists/${list.list_id}/items`, { title, expires_on, lead_days: [30, 7] }, list.key, now);
    await add("Passport", "2027-03-31");
    await add("Insurance", "2027-03-31");
    await add("Later", "2027-08-01");

    const result = await runReminders(env, "2027-03-01");
    expect(result).toEqual({ lists: 1, emails_sent: 1, skipped: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(sent[0].key).toBe("secret");
    expect(sent[0].body.to).toEqual([{ email: "me@example.com" }]);
    expect(sent[0].body.subject).toBe("2 things to renew soon");
    expect(sent[0].body.htmlContent).toContain("https://renewals.test"); // where the list was made

    // Same day again: nothing left to send.
    expect(await runReminders(env, "2027-03-01")).toEqual({ lists: 0, emails_sent: 0, skipped: 0 });
    const view = await call(env, "GET", `/api/lists/${list.list_id}`, undefined, list.key, now);
    expect(view.body.items.map((i: any) => i.next_reminder)).toEqual(["2027-03-24", "2027-03-24", "2027-07-02"]);
  });

  it("catches up on a missed day and skips lists without email", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 201 }));
    const env = makeEnv();
    const now = new Date("2027-03-01T09:00:00Z");
    const list = (await call(env, "POST", "/api/lists", {}, undefined, now)).body;
    await call(env, "POST", `/api/lists/${list.list_id}/items`, { title: "x", expires_on: "2027-03-08", lead_days: [7] }, list.key, now);
    expect(await runReminders(env, "2027-03-03")).toEqual({ lists: 1, emails_sent: 0, skipped: 1 });
  });

  it("keeps going when the email service refuses one", async () => {
    vi.stubGlobal("fetch", async () => new Response("nope", { status: 400 }));
    const env = makeEnv({ BREVO_API_KEY: "k", MAIL_FROM: "bot@example.com" });
    const now = new Date("2027-03-01T09:00:00Z");
    const list = (await call(env, "POST", "/api/lists", { email: "a@example.com" }, undefined, now)).body;
    await call(env, "POST", `/api/lists/${list.list_id}/items`, { title: "x", expires_on: "2027-03-01", lead_days: [0] }, list.key, now);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runReminders(env, "2027-03-01")).toEqual({ lists: 1, emails_sent: 0, skipped: 1 });
  });
});
