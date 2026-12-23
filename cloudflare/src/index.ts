// Renewals on Cloudflare Workers: the API, the page, and the daily reminder job in one Worker.
import { type MailEnv, mailOn, validEmail } from "./brevo";
import { KINDS, cleanItem, status, toIcs } from "./core";
import { daysBetween, toDay } from "./dates";
import { type Ctx, Router, bearer, forbidden, invalid, json, notFound, readJson } from "./http";
import { servePage } from "./page";
import { runReminders } from "./reminders";
import { type ListRow, Store } from "./store";

export interface Env extends MailEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_URL?: string;
}

type C = Ctx<Env>;

const emailState = (env: Env, email: string | null) => (!email ? "none" : mailOn(env) ? "on" : "off");

function cleanEmail(value: unknown): string | null {
  const email = String(value ?? "").trim().toLowerCase() || null;
  if (email && !validEmail(email)) throw invalid("That email address doesn't look right");
  return email;
}

async function authed(c: C): Promise<{ store: Store; list: ListRow }> {
  const store = new Store(c.env.DB);
  await store.ready();
  const list = await store.checkKey(c.params[0], bearer(c.req, c.url));
  if (!list) throw forbidden("This link is wrong or the list was deleted");
  return { store, list };
}

export const router = new Router<Env>()
  .on("GET", "/api/kinds", () => json(200, KINDS, { "cache-control": "public, max-age=3600" }))
  .on("POST", "/api/lists", async (c) => {
    const email = cleanEmail((await readJson(c.req)).email);
    const store = new Store(c.env.DB);
    await store.ready();
    const { listId, key } = await store.createList(email, c.now, c.env.APP_URL || c.url.origin);
    return json(201, { list_id: listId, key, email_state: emailState(c.env, email) });
  })
  .on("GET", "/api/lists/([\\w-]+)", async (c) => {
    const { store, list } = await authed(c);
    const today = toDay(c.now);
    const items = (await store.listItems(list.id)).map((it) => ({
      ...it,
      days_left: daysBetween(today, it.expires_on),
      status: status(it.expires_on, today),
    }));
    return json(200, { list_id: list.id, email: list.email, email_state: emailState(c.env, list.email), today, items });
  })
  .on("DELETE", "/api/lists/([\\w-]+)", async (c) => {
    const { store, list } = await authed(c);
    await store.deleteList(list.id);
    return json(200, { deleted: true });
  })
  .on("PUT", "/api/lists/([\\w-]+)/email", async (c) => {
    const { store, list } = await authed(c);
    const email = cleanEmail((await readJson(c.req)).email);
    await store.setEmail(list.id, email);
    return json(200, { email, email_state: emailState(c.env, email) });
  })
  .on("POST", "/api/lists/([\\w-]+)/items", async (c) => {
    const { store, list } = await authed(c);
    const item = cleanItem(await readJson(c.req));
    return json(201, await store.putItem(list.id, item, toDay(c.now), c.now));
  })
  .on("PUT", "/api/lists/([\\w-]+)/items/([\\w-]+)", async (c) => {
    const { store, list } = await authed(c);
    const item = cleanItem(await readJson(c.req));
    const saved = await store.putItem(list.id, item, toDay(c.now), c.now, c.params[1]);
    if (!saved) throw notFound("That item is gone");
    return json(200, saved);
  })
  .on("DELETE", "/api/lists/([\\w-]+)/items/([\\w-]+)", async (c) => {
    const { store, list } = await authed(c);
    await store.deleteItem(list.id, c.params[1]);
    return json(200, { deleted: true });
  })
  .on("GET", "/api/lists/([\\w-]+)/calendar\\.ics", async (c) => {
    const { store, list } = await authed(c);
    return new Response(toIcs(await store.listItems(list.id), list.id), {
      headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-cache" },
    });
  });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return (await router.handle(req, env)) ?? servePage(req, env.ASSETS);
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runReminders(env, toDay(new Date(event.scheduledTime))));
  },
} satisfies ExportedHandler<Env>;
