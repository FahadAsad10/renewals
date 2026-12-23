// D1 access. Two tables: lists (who, key hash, email) and items (one row per thing that expires).
// items.next_reminder is indexed, so the daily job reads only what is due.
import { addDays } from "./dates";
import { invalid } from "./http";
import { ensureSchema } from "./schema";
import { sameDigest, sha256, token } from "./secret";
import { type Item, type PublicItem, nextReminder } from "./core";

export const MAX_ITEMS = 50;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS lists (
     id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, email TEXT, created TEXT NOT NULL, app_url TEXT)`,
  `CREATE TABLE IF NOT EXISTS items (
     list_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL,
     expires_on TEXT NOT NULL, lead_days TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
     next_reminder TEXT, updated TEXT NOT NULL, PRIMARY KEY (list_id, id))`,
  `CREATE INDEX IF NOT EXISTS items_due ON items (next_reminder)`,
];

export interface ListRow {
  id: string;
  key_hash: string;
  email: string | null;
  created: string;
}

interface ItemRow {
  list_id: string;
  id: string;
  title: string;
  kind: string;
  expires_on: string;
  lead_days: string;
  notes: string;
  next_reminder: string | null;
}

export class Store {
  constructor(private db: D1Database) {}

  ready() {
    return ensureSchema(this.db, SCHEMA);
  }

  /** appUrl is where the list was made, so the daily email can link back to it. */
  async createList(email: string | null, now: Date, appUrl: string | null = null): Promise<{ listId: string; key: string }> {
    const listId = token(12);
    const key = token(32);
    await this.db
      .prepare("INSERT INTO lists (id, key_hash, email, created, app_url) VALUES (?, ?, ?, ?, ?)")
      .bind(listId, await sha256(key), email, now.toISOString(), appUrl)
      .run();
    return { listId, key };
  }

  getList(listId: string) {
    return this.db.prepare("SELECT * FROM lists WHERE id = ?").bind(listId).first<ListRow>();
  }

  /** The list row if the key is right, else null. */
  async checkKey(listId: string, key: string | null): Promise<ListRow | null> {
    if (!key) return null;
    const row = await this.getList(listId);
    if (!row || !sameDigest(row.key_hash, await sha256(key))) return null;
    return row;
  }

  async setEmail(listId: string, email: string | null) {
    await this.db.prepare("UPDATE lists SET email = ? WHERE id = ?").bind(email, listId).run();
  }

  async listItems(listId: string): Promise<PublicItem[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM items WHERE list_id = ? ORDER BY expires_on, id")
      .bind(listId)
      .all<ItemRow>();
    return results.map(toPublic);
  }

  async putItem(listId: string, item: Item, today: string, now: Date, itemId?: string): Promise<PublicItem | null> {
    const next = nextReminder(item.expires_on, item.lead_days, today);
    const leads = JSON.stringify(item.lead_days);
    if (!itemId) {
      const id = token(8);
      // The count check and the insert are one statement, so two quick adds can't pass 50.
      const res = await this.db
        .prepare(
          `INSERT INTO items (list_id, id, title, kind, expires_on, lead_days, notes, next_reminder, updated)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE (SELECT COUNT(*) FROM items WHERE list_id = ?) < ?`,
        )
        .bind(listId, id, item.title, item.kind, item.expires_on, leads, item.notes, next, now.toISOString(), listId, MAX_ITEMS)
        .run();
      if (!res.meta.changes) throw invalid(`A list can hold ${MAX_ITEMS} things`);
      return { item_id: id, ...item, next_reminder: next };
    }
    const res = await this.db
      .prepare(
        `UPDATE items SET title = ?, kind = ?, expires_on = ?, lead_days = ?, notes = ?, next_reminder = ?, updated = ?
         WHERE list_id = ? AND id = ?`,
      )
      .bind(item.title, item.kind, item.expires_on, leads, item.notes, next, now.toISOString(), listId, itemId)
      .run();
    if (!res.meta.changes) return null;
    return { item_id: itemId, ...item, next_reminder: next };
  }

  async deleteItem(listId: string, itemId: string) {
    await this.db.prepare("DELETE FROM items WHERE list_id = ? AND id = ?").bind(listId, itemId).run();
  }

  async deleteList(listId: string) {
    await this.db.batch([
      this.db.prepare("DELETE FROM items WHERE list_id = ?").bind(listId),
      this.db.prepare("DELETE FROM lists WHERE id = ?").bind(listId),
    ]);
  }

  /** Items whose next reminder falls between two days, with the list's email. */
  async dueBetween(from: string, to: string) {
    const { results } = await this.db
      .prepare(
        `SELECT items.*, lists.email, lists.app_url FROM items JOIN lists ON lists.id = items.list_id
         WHERE items.next_reminder BETWEEN ? AND ? ORDER BY items.list_id, items.expires_on`,
      )
      .bind(from, to)
      .all<ItemRow & { email: string | null; app_url: string | null }>();
    return results;
  }

  /** After a reminder went out, point each item at its next reminder (or none). */
  async advance(rows: ItemRow[], today: string) {
    if (!rows.length) return;
    const tomorrow = addDays(today, 1);
    await this.db.batch(
      rows.map((r) =>
        this.db
          .prepare("UPDATE items SET next_reminder = ? WHERE list_id = ? AND id = ?")
          .bind(nextReminder(r.expires_on, JSON.parse(r.lead_days), tomorrow), r.list_id, r.id),
      ),
    );
  }
}

function toPublic(r: ItemRow): PublicItem {
  return {
    item_id: r.id,
    title: r.title,
    kind: r.kind,
    expires_on: r.expires_on,
    lead_days: JSON.parse(r.lead_days),
    notes: r.notes,
    next_reminder: r.next_reminder,
  };
}
