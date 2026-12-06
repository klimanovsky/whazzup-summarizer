/**
 * Local SQLite storage (SPEC §4.1, §4.3), using Node's built-in `node:sqlite`.
 */
import { DatabaseSync } from "node:sqlite";
import type { GroupInfo } from "../core/groups.js";
import type { MessageKind, StoredMessage } from "../core/messages.js";

export interface StoredRow extends StoredMessage {
  editedAt: number | null;
  deleted: boolean;
}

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
  close(): void;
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
      return (between.all(from, to) as unknown as MessageDbRow[]).map((r) => ({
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
      }));
    },
    pendingReadReceipts(groupJids) {
      if (groupJids.length === 0) return [];
      const placeholders = groupJids.map(() => "?").join(", ");
      return db
        .prepare(
          `SELECT group_jid AS groupJid, id, sender_jid AS senderJid FROM messages
           WHERE receipt_sent = 0 AND from_me = 0 AND group_jid IN (${placeholders})
           ORDER BY ts, rowid`,
        )
        .all(...groupJids) as unknown as PendingReceipt[];
    },
    markReceiptsSent(keys) {
      db.exec("BEGIN");
      for (const k of keys) markSent.run(k.groupJid, k.id);
      db.exec("COMMIT");
    },
    close() {
      db.close();
    },
  };
}
