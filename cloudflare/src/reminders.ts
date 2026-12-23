// Runs once a day from a Cron Trigger. Sends one email per list with everything due.
import { escapeHtml, mailOn, sendMail } from "./brevo";
import { reminderText } from "./core";
import { addDays } from "./dates";
import type { Env } from "./index";
import { Store } from "./store";

const CATCH_UP_DAYS = 3; // if a run is missed, the next one still sends what was due

export async function runReminders(env: Env, today: string) {
  const store = new Store(env.DB);
  await store.ready();
  const rows = await store.dueBetween(addDays(today, -CATCH_UP_DAYS), today);
  const byList = new Map<string, typeof rows>();
  for (const r of rows) byList.set(r.list_id, [...(byList.get(r.list_id) ?? []), r]);

  let sent = 0;
  let skipped = 0;
  for (const [listId, items] of byList) {
    const email = items[0].email;
    const lines = items.filter((r) => r.expires_on >= today).map((r) => reminderText(r.title, r.expires_on, today));
    if (email && lines.length && mailOn(env)) {
      try {
        await sendReminder(env, email, lines, env.APP_URL || items[0].app_url || "");
        sent++;
      } catch (err) {
        console.error(`could not email list ${listId}`, err);
        skipped++;
      }
    } else {
      skipped++;
    }
    await store.advance(items, today);
  }
  const result = { lists: byList.size, emails_sent: sent, skipped };
  console.log(`reminder run ${today}`, JSON.stringify(result));
  return result;
}

async function sendReminder(env: Env, to: string, lines: string[], url: string) {
  const text = `${lines.join("\n")}\n\nYour list: ${url}\n`;
  const items = lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("");
  const html =
    '<div style="font-family:Georgia,serif;color:#2a231b;max-width:520px">' +
    `<p style="font-size:17px">Hi, a quick nudge about what is coming up:</p><ul>${items}</ul>` +
    (url ? `<p><a href="${escapeHtml(url)}" style="color:#c4502a">Open your list</a></p>` : "") +
    '<p style="color:#857a69;font-size:13px">You get this because you added these dates to ' +
    "Renewals. Remove them from the list to stop the emails.</p></div>";
  const subject = lines.length === 1 ? lines[0] : `${lines.length} things to renew soon`;
  await sendMail(env, to, subject, text, html);
}
