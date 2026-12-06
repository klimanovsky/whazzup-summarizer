/**
 * Local SQLite storage (SPEC §4.1, §4.3), using Node's built-in `node:sqlite`.
 */
import { DatabaseSync } from "node:sqlite";
import type { GroupInfo } from "../core/groups.js";
import type { MessageKind, StoredMessage, StoredRow } from "../core/messages.js";

export type { StoredRow } from "../core/messages.js";

export interface ReceiptKey {
  groupJid: string;
  id: string;
}

export interface PendingReceipt extends ReceiptKey {
  senderJid: string;
}

export interface Store {
  upsertGroups(groups: GroupInfo[], nowSeconds: number): void;
  listGroups(): GroupInfo[];
  /** Returns false when the message was already stored. */
  saveMessage(message: StoredMessage, nowSeconds: number): boolean;
  applyEdit(groupJid: string, id: string, text: string, editedAt: number): boolean;
  applyDelete(groupJid: string, id: string): boolean;
  /** Messages with fromSeconds <= timestamp <= toSeconds, oldest first. */
  messagesBetween(fromSeconds: number, toSeconds: number): StoredRow[];
  pendingReadReceipts(groupJids: string[]): PendingReceipt[];
  markReceiptsSent(keys: ReceiptKey[]): void;
  /** Stored, not deleted messages of the groups that no urgent check has seen yet. */
  untriagedMessages(groupJids: string[]): StoredRow[];
  markTriaged(keys: ReceiptKey[]): void;
  recordRun(job: string, date: string, at: number): void;
  lastRun(job: string, date: string): number | null;
  addSpend(entry: SpendEntry): void;
  /** Total USD spent on a local date. */
  spentOn(date: string): number;
  alertSent(fingerprint: string): boolean;
  recordAlert(fingerprint: string, title: string, at: number): void;
  /** Titles of alerts sent at or after the given time, oldest first. */
  recentAlerts(sinceSeconds: number): string[];
  getState(key: string): string | null;
  setState(key: string, value: string): void;
  close(): void;
}

export interface SpendEntry {
  date: string;
  model: string;
  purpose: string;
  usd: number;
  at: number;
}

const MIGRATIONS = [
  `
  CREATE TABLE groups (
    jid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE messages (
    group_jid TEXT NOT NULL,
    id TEXT NOT NULL,
    sender_jid TEXT NOT NULL,
    sender_name TEXT,
    from_me INTEGER NOT NULL,
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    quoted_id TEXT,
    edited_at INTEGER,
    deleted INTEGER NOT NULL DEFAULT 0,
    receipt_sent INTEGER NOT NULL DEFAULT 0,
    ingested_at INTEGER NOT NULL,
    PRIMARY KEY (group_jid, id)
  );
  CREATE INDEX messages_ts ON messages (ts);
  `,
  `
  ALTER TABLE messages ADD COLUMN triaged INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE job_runs (
    job TEXT NOT NULL,
    date TEXT NOT NULL,
    ran_at INTEGER NOT NULL,
    PRIMARY KEY (job, date)
  );
  CREATE TABLE spend (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    model TEXT NOT NULL,
    purpose TEXT NOT NULL,
    usd REAL NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX spend_date ON spend (date);
  CREATE TABLE alerts (
    fingerprint TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    sent_at INTEGER NOT NULL
  );
  CREATE TABLE state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
];

interface MessageDbRow {
  group_jid: string;
  id: string;
  sender_jid: string;
  sender_name: string | null;
  from_me: number;
  ts: number;
  kind: string;
  text: string;
  quoted_id: string | null;
  edited_at: number | null;
  deleted: number;
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    db.exec(MIGRATIONS[v] as string);
    db.exec(`PRAGMA user_version = ${v + 1}`);
    db.exec("COMMIT");
  }
}

export function openStore(path: string): Store {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  migrate(db);

  const upsertGroup = db.prepare(
    `INSERT INTO groups (jid, name, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (jid) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
  );
  const insertMessage = db.prepare(
    `INSERT OR IGNORE INTO messages
     (group_jid, id, sender_jid, sender_name, from_me, ts, kind, text, quoted_id, ingested_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const edit = db.prepare(
    "UPDATE messages SET text = ?, edited_at = ? WHERE group_jid = ? AND id = ? AND deleted = 0",
  );
  const del = db.prepare(
    "UPDATE messages SET text = '', deleted = 1 WHERE group_jid = ? AND id = ?",
  );
  const between = db.prepare("SELECT * FROM messages WHERE ts BETWEEN ? AND ? ORDER BY ts, rowid");
  const markSent = db.prepare(
    "UPDATE messages SET receipt_sent = 1 WHERE group_jid = ? AND id = ?",
  );
  const markTriaged = db.prepare("UPDATE messages SET triaged = 1 WHERE group_jid = ? AND id = ?");
  const toRow = (r: MessageDbRow): StoredRow => ({
    groupJid: r.group_jid,
    id: r.id,
    senderJid: r.sender_jid,
    senderName: r.sender_name,
    fromMe: r.from_me === 1,
    timestamp: r.ts,
    kind: r.kind as MessageKind,
    text: r.text,
    quotedId: r.quoted_id,
    editedAt: r.edited_at,
    deleted: r.deleted === 1,
  });
  const inGroups = (groupJids: string[]) => groupJids.map(() => "?").join(", ");
  const inTransaction = (fn: () => void) => {
    db.exec("BEGIN");
    try {
      fn();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  return {
    upsertGroups(groups, now) {
      for (const g of groups) upsertGroup.run(g.jid, g.name, now);
    },
    listGroups() {
      return db
        .prepare("SELECT jid, name FROM groups ORDER BY rowid")
        .all() as unknown as GroupInfo[];
    },
    saveMessage(m, now) {
      const result = insertMessage.run(
        m.groupJid,
        m.id,
        m.senderJid,
        m.senderName,
        m.fromMe ? 1 : 0,
        m.timestamp,
        m.kind,
        m.text,
        m.quotedId,
        now,
      );
      return result.changes > 0;
    },
    applyEdit(groupJid, id, text, editedAt) {
      return edit.run(text, editedAt, groupJid, id).changes > 0;
    },
    applyDelete(groupJid, id) {
      return del.run(groupJid, id).changes > 0;
    },
    messagesBetween(from, to) {
      return (between.all(from, to) as unknown as MessageDbRow[]).map(toRow);
    },
    pendingReadReceipts(groupJids) {
      if (groupJids.length === 0) return [];
      return db
        .prepare(
          `SELECT group_jid AS groupJid, id, sender_jid AS senderJid FROM messages
           WHERE receipt_sent = 0 AND from_me = 0 AND group_jid IN (${inGroups(groupJids)})
           ORDER BY ts, rowid`,
        )
        .all(...groupJids) as unknown as PendingReceipt[];
    },
    markReceiptsSent(keys) {
      inTransaction(() => {
        for (const k of keys) markSent.run(k.groupJid, k.id);
      });
    },
    untriagedMessages(groupJids) {
      if (groupJids.length === 0) return [];
      const rows = db
        .prepare(
          `SELECT * FROM messages
           WHERE triaged = 0 AND deleted = 0 AND group_jid IN (${inGroups(groupJids)})
           ORDER BY ts, rowid`,
        )
        .all(...groupJids) as unknown as MessageDbRow[];
      return rows.map(toRow);
    },
    markTriaged(keys) {
      inTransaction(() => {
        for (const k of keys) markTriaged.run(k.groupJid, k.id);
      });
    },
    recordRun(job, date, at) {
      db.prepare(
        `INSERT INTO job_runs (job, date, ran_at) VALUES (?, ?, ?)
         ON CONFLICT (job, date) DO UPDATE SET ran_at = excluded.ran_at`,
      ).run(job, date, at);
    },
    lastRun(job, date) {
      const r = db
        .prepare("SELECT ran_at FROM job_runs WHERE job = ? AND date = ?")
        .get(job, date) as { ran_at: number } | undefined;
      return r?.ran_at ?? null;
    },
    addSpend(e) {
      db.prepare("INSERT INTO spend (date, model, purpose, usd, at) VALUES (?, ?, ?, ?, ?)").run(
        e.date,
        e.model,
        e.purpose,
        e.usd,
        e.at,
      );
    },
    spentOn(date) {
      const r = db
        .prepare("SELECT COALESCE(SUM(usd), 0) AS total FROM spend WHERE date = ?")
        .get(date) as { total: number };
      return r.total;
    },
    alertSent(fingerprint) {
      return (
        db.prepare("SELECT 1 FROM alerts WHERE fingerprint = ?").get(fingerprint) !== undefined
      );
    },
    recordAlert(fingerprint, title, at) {
      db.prepare("INSERT OR IGNORE INTO alerts (fingerprint, title, sent_at) VALUES (?, ?, ?)").run(
        fingerprint,
        title,
        at,
      );
    },
    recentAlerts(since) {
      const rows = db
        .prepare("SELECT title FROM alerts WHERE sent_at >= ? ORDER BY sent_at, rowid")
        .all(since) as { title: string }[];
      return rows.map((r) => r.title);
    },
    getState(key) {
      const r = db.prepare("SELECT value FROM state WHERE key = ?").get(key) as
        { value: string } | undefined;
      return r?.value ?? null;
    },
    setState(key, value) {
      db.prepare(
        "INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      ).run(key, value);
    },
    close() {
      db.close();
    },
  };
}
