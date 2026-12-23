// A stand-in for the real API, used only on the demo copy (GitHub Pages).
// Same routes and answers as src/renewals/handler.py, kept in localStorage.
(function () {
  const KINDS = {
    permesso: { label: "Permesso di soggiorno", lead_days: [90, 60, 30, 7] },
    passport: { label: "Passport", lead_days: [180, 90, 30] },
    id_card: { label: "ID card", lead_days: [90, 30] },
    licence: { label: "Driving licence", lead_days: [90, 30] },
    insurance: { label: "Insurance", lead_days: [30, 7, 1] },
    health_card: { label: "Health card", lead_days: [60, 14] },
    car_check: { label: "Car tax or MOT check", lead_days: [30, 7] },
    rent: { label: "Rent contract", lead_days: [180, 90, 30] },
    subscription: { label: "Subscription or free trial", lead_days: [7, 1] },
    other: { label: "Something else", lead_days: [30, 7] },
  };
  const KEY = "renewals-demo-db";
  const iso = (d) => d.toISOString().slice(0, 10);
  const today = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); };
  const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
  const parse = (s) => new Date(s + "T00:00:00Z");
  const rid = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
  const load = () => JSON.parse(localStorage.getItem(KEY) || "{}");
  const save = (db) => localStorage.setItem(KEY, JSON.stringify(db));

  function nextReminder(exp, leads, t) {
    const days = [...new Set(leads.map((d) => iso(addDays(parse(exp), -d))).concat([exp]))].sort();
    return days.find((d) => d >= iso(t)) || null;
  }
  function clean(b) {
    const title = String(b.title || "").trim();
    if (!title) throw new Error("Give it a name, for example 'My permesso'");
    if (title.length > 80) throw new Error("Keep the name under 80 characters");
    const kind = b.kind || "other";
    if (!KINDS[kind]) throw new Error("Unknown kind");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.expires_on || "")) throw new Error("expires_on must be a date like 2027-03-31");
    let leads = (b.lead_days && b.lead_days.length ? b.lead_days : KINDS[kind].lead_days).map(Number);
    if (leads.some((d) => !Number.isInteger(d) || d < 0 || d > 365) || leads.length > 6)
      throw new Error("Pick between 1 and 6 reminders, each 0 to 365 days before");
    leads = [...new Set(leads)].sort((a, b) => b - a);
    return { title, kind, expires_on: b.expires_on, lead_days: leads, notes: String(b.notes || "").trim().slice(0, 500) };
  }
  function seed(list) {
    const t = today();
    const add = (title, kind, inDays, notes) => {
      const id = rid(6), exp = iso(addDays(t, inDays));
      list.items[id] = { item_id: id, title, kind, expires_on: exp, lead_days: KINDS[kind].lead_days, notes, next_reminder: nextReminder(exp, KINDS[kind].lead_days, t) };
    };
    add("Permesso di soggiorno", "permesso", 52, "Kit from the post office, then the Questura appointment.");
    add("Car insurance (RCA)", "insurance", 9, "");
    add("Streaming free trial", "subscription", 2, "Cancel before it starts charging.");
    add("Passport", "passport", 410, "");
    add("Tessera sanitaria", "health_card", 140, "");
  }
  function view(list, id) {
    const t = today();
    const items = Object.values(list.items).map((i) => {
      const left = Math.round((parse(i.expires_on) - t) / 86400000);
      return { ...i, days_left: left, status: left < 0 ? "expired" : left <= 30 ? "soon" : "fine" };
    }).sort((a, b) => a.expires_on.localeCompare(b.expires_on));
    return { list_id: id, email: list.email || null, email_state: list.email ? "demo" : "none", today: iso(t), items };
  }
  function ics(list, id) {
    const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//renewals//EN", "X-WR-CALNAME:Renewals"];
    for (const i of Object.values(list.items)) {
      const d = i.expires_on.replaceAll("-", "");
      out.push("BEGIN:VEVENT", `UID:${i.item_id}@${id}.renewals`, `DTSTART;VALUE=DATE:${d}`, `SUMMARY:${i.title} expires`, "END:VEVENT");
    }
    out.push("END:VCALENDAR");
    return out.join("\r\n");
  }

  window.DemoApi = async function (method, path, body, key) {
    await new Promise((r) => setTimeout(r, 120));
    const db = load();
    let m;
    const ok = (status, data) => ({ status, data });
    const fail = (status, error) => ({ status, data: { error } });
    try {
      if (method === "GET" && path === "/api/kinds") return ok(200, KINDS);
      if (method === "POST" && path === "/api/lists") {
        const id = rid(9), k = rid(24);
        db[id] = { key: k, email: (body.email || "").trim().toLowerCase() || null, items: {} };
        seed(db[id]); save(db);
        return ok(201, { list_id: id, key: k, email_state: db[id].email ? "demo" : "none" });
      }
      if ((m = path.match(/^\/api\/lists\/([\w-]+)(.*)$/))) {
        const [, id, rest] = m, list = db[id];
        if (!list || list.key !== key) return fail(403, "This link is wrong or the list was deleted");
        if (method === "GET" && rest === "") return ok(200, view(list, id));
        if (method === "GET" && rest === "/calendar.ics") return ok(200, ics(list, id));
        if (method === "DELETE" && rest === "") { delete db[id]; save(db); return ok(200, { deleted: true }); }
        if (method === "PUT" && rest === "/email") { list.email = (body.email || "").trim().toLowerCase() || null; save(db); return ok(200, { email: list.email, email_state: list.email ? "demo" : "none" }); }
        if (method === "POST" && rest === "/items") {
          if (Object.keys(list.items).length >= 50) return fail(400, "A list can hold 50 things");
          const it = clean(body), iid = rid(6);
          list.items[iid] = { item_id: iid, ...it, next_reminder: nextReminder(it.expires_on, it.lead_days, today()) };
          save(db); return ok(201, list.items[iid]);
        }
        if ((m = rest.match(/^\/items\/([\w-]+)$/))) {
          const iid = m[1];
          if (!list.items[iid]) return fail(404, "That item is gone");
          if (method === "DELETE") { delete list.items[iid]; save(db); return ok(200, { deleted: true }); }
          if (method === "PUT") { const it = clean(body); list.items[iid] = { item_id: iid, ...it, next_reminder: nextReminder(it.expires_on, it.lead_days, today()) }; save(db); return ok(200, list.items[iid]); }
        }
      }
      return fail(404, "Not found");
    } catch (e) { return fail(400, e.message); }
  };
})();
