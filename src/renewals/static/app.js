(function () {
  const LIVE = document.documentElement.dataset.mode === "live";
  const $ = (id) => document.getElementById(id);
  const STORE = "renewals-list";
  let kinds = {};
  let session = null; // { id, key }
  let current = null;

  async function api(method, path, body) {
    if (!LIVE) {
      const r = await window.DemoApi(method, path, body || {}, session && session.key);
      if (r.status >= 400) throw new Error(r.data.error);
      return r.data;
    }
    const res = await fetch(path, {
      method,
      headers: { "content-type": "application/json", ...(session ? { authorization: "Bearer " + session.key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
    return data;
  }

  function readSession() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get("l") && h.get("k")) {
      const s = { id: h.get("l"), key: h.get("k") };
      localStorage.setItem(STORE, JSON.stringify(s));
      return s;
    }
    try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; }
  }
  const base = () => location.origin + location.pathname;
  const privateUrl = () => base() + "#l=" + session.id + "&k=" + session.key;
  const icsUrl = () => (LIVE ? location.origin : base().replace(/\/[^/]*$/, "")) + "/api/lists/" + session.id + "/calendar.ics?key=" + session.key;

  function fmtDate(s) {
    return new Date(s + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }

  function render(v) {
    current = v;
    $("today").textContent = "today " + fmtDate(v.today);
    const ol = $("items");
    ol.replaceChildren();
    $("empty").hidden = v.items.length > 0;
    for (const it of v.items) {
      const li = $("itemTpl").content.firstElementChild.cloneNode(true);
      li.classList.add(it.status);
      li.dataset.id = it.item_id;
      const left = it.days_left;
      li.querySelector(".days").textContent = left < 0 ? String(-left) : String(left);
      li.querySelector(".days-label").textContent = left < 0 ? "days ago" : left === 1 ? "day left" : "days left";
      li.querySelector(".title").textContent = it.title;
      const label = (kinds[it.kind] || {}).label || it.kind;
      const next = it.next_reminder ? "next email " + fmtDate(it.next_reminder) : "no more emails";
      li.querySelector(".meta").textContent = label + " · expires " + fmtDate(it.expires_on) + " · " + next;
      li.querySelector(".notes").textContent = it.notes || "";
      ol.append(li);
    }
    $("emailInput").value = v.email || "";
    const st = $("emailState");
    st.className = "small";
    if (v.email_state === "none") st.textContent = "No email yet. Add one and reminders go there.";
    else if (v.email_state === "verified") { st.textContent = "Reminders go to " + v.email + "."; st.classList.add("state-ok"); }
    else if (v.email_state === "pending") { st.textContent = "Check " + v.email + " for a message from Amazon Web Services and click the link in it. Until then no reminders can reach you."; st.classList.add("state-wait"); }
    else if (v.email_state === "on") { st.textContent = "Reminders go to " + v.email + "."; st.classList.add("state-ok"); }
    else if (v.email_state === "off") { st.textContent = "Email isn't set up on this server yet, so nothing goes to " + v.email + ". The calendar link below still works."; st.classList.add("state-wait"); }
    else if (v.email_state === "demo") st.textContent = "In the demo no email is sent. In the full version reminders go to " + v.email + ".";
    else st.textContent = "Email reminders are switched off on this server.";
    $("privUrl").value = privateUrl();
    $("icsUrl").value = LIVE ? icsUrl() : "Available in the full version";
  }

  async function refresh() {
    try { render(await api("GET", "/api/lists/" + session.id)); }
    catch (e) {
      localStorage.removeItem(STORE); session = null; show();
      alertMsg(e.message);
    }
  }

  function alertMsg(text, bad = true) {
    const m = $("formMsg");
    m.textContent = text; m.classList.toggle("bad", bad);
    clearTimeout(alertMsg.t); alertMsg.t = setTimeout(() => (m.textContent = ""), 5000);
  }

  function show() {
    $("welcome").hidden = !!session;
    $("board").hidden = !session;
    if (session) refresh();
  }

  function fillKinds() {
    const sel = $("fKind");
    sel.replaceChildren();
    for (const [k, v] of Object.entries(kinds)) {
      const o = document.createElement("option"); o.value = k; o.textContent = v.label; sel.append(o);
    }
    sel.addEventListener("change", () => { $("fLeads").value = kinds[sel.value].lead_days.join(", "); });
    $("fLeads").value = kinds[sel.value].lead_days.join(", ");
  }

  function resetForm() {
    $("itemForm").reset(); $("editId").value = "";
    $("formTitle").textContent = "Add something that expires";
    $("saveBtn").textContent = "Add it"; $("cancelEdit").hidden = true;
    $("fLeads").value = kinds[$("fKind").value].lead_days.join(", ");
  }

  function startEdit(it, renewed) {
    $("editId").value = it.item_id;
    $("fTitle").value = it.title; $("fKind").value = it.kind;
    $("fLeads").value = it.lead_days.join(", "); $("fNotes").value = it.notes || "";
    $("fDate").value = renewed ? "" : it.expires_on;
    $("formTitle").textContent = renewed ? "Renewed. When does the new one expire?" : "Edit " + it.title;
    $("saveBtn").textContent = "Save"; $("cancelEdit").hidden = false;
    $("itemForm").scrollIntoView({ behavior: "smooth", block: "center" });
    (renewed ? $("fDate") : $("fTitle")).focus();
  }

  async function init() {
    $("where").textContent = LIVE ? "running on aws" : "demo, saved in this browser";
    $("demoNote").hidden = LIVE;
    kinds = await api("GET", "/api/kinds");
    fillKinds();
    session = readSession();
    if (location.hash) history.replaceState(null, "", location.pathname);
    show();

    $("startForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      try {
        const r = await api("POST", "/api/lists", { email: $("startEmail").value });
        session = { id: r.list_id, key: r.key };
        localStorage.setItem(STORE, JSON.stringify(session));
        show();
      } catch (err) { window.alert(err.message); }
      btn.disabled = false;
    });

    $("itemForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const leads = $("fLeads").value.split(/[,\s]+/).filter(Boolean).map(Number);
      const body = { title: $("fTitle").value, kind: $("fKind").value, expires_on: $("fDate").value, lead_days: leads, notes: $("fNotes").value };
      const id = $("editId").value;
      try {
        await api(id ? "PUT" : "POST", "/api/lists/" + session.id + "/items" + (id ? "/" + id : ""), body);
        resetForm(); alertMsg(id ? "Saved." : "Added.", false); refresh();
      } catch (err) { alertMsg(err.message); }
    });
    $("cancelEdit").addEventListener("click", resetForm);

    $("items").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-act]"); if (!btn) return;
      const id = btn.closest(".item").dataset.id;
      const it = current.items.find((i) => i.item_id === id);
      if (btn.dataset.act === "edit") startEdit(it, false);
      if (btn.dataset.act === "renewed") startEdit(it, true);
      if (btn.dataset.act === "delete" && window.confirm("Delete " + it.title + "?")) {
        await api("DELETE", "/api/lists/" + session.id + "/items/" + id); refresh();
      }
    });

    $("emailForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try { await api("PUT", "/api/lists/" + session.id + "/email", { email: $("emailInput").value }); refresh(); }
      catch (err) { $("emailState").textContent = err.message; }
    });

    document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
      const input = $(b.dataset.copy); input.select();
      try { await navigator.clipboard.writeText(input.value); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); } catch { /* selected, user can copy */ }
    }));

    $("deleteList").addEventListener("click", async () => {
      if (!window.confirm("Delete the whole list and your email address? This can't be undone.")) return;
      await api("DELETE", "/api/lists/" + session.id);
      localStorage.removeItem(STORE); session = null; show();
    });
  }
  init();
})();
