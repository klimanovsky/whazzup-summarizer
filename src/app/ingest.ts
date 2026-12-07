/**
 * Ingest: stores messages of selected groups and sends read receipts (SPEC §4.1, §4.3).
 * Logs ids and counts only, never message content (CLAUDE.md guardrail 3).
 */
import type { Config } from "../core/config.js";
import { resolveSelectedGroups, type GroupInfo, type GroupSelection } from "../core/groups.js";
import { isWithinHistoryWindow, normalizeMessage, type IncomingMessage } from "../core/messages.js";
import type { PendingReceipt, Store } from "../store/store.js";

export type LogFields = Record<string, string | number | boolean>;

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
}

export interface IngestDeps {
  store: Store;
  markRead(keys: PendingReceipt[]): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;
  config(): Config;
  /** Seconds since epoch. */
  now(): number;
  log: Logger;
}

export interface IngestResult {
  saved: number;
  edited: number;
  deleted: number;
  skipped: number;
}

export interface Ingest {
  refreshGroups(): Promise<GroupSelection>;
  handleMessages(messages: IncomingMessage[], source: "live" | "history"): Promise<IngestResult>;
  /** Sends every pending read receipt now, whatever the mode (used after the digest). */
  flushReceipts(): Promise<number>;
  /**
   * On (re)connect: retries receipts that failed earlier, only with `after_capture`.
   * With `after_digest` or `never` it sends nothing (SPEC §4.3).
   */
  resumeReceipts(): Promise<number>;
  selectedGroups(): string[];
}

export function createIngest(deps: IngestDeps): Ingest {
  let selected = new Set<string>();

  async function flushReceipts(): Promise<number> {
    const pending = deps.store.pendingReadReceipts([...selected]);
    if (pending.length === 0) return 0;
    try {
      await deps.markRead(pending);
    } catch {
      deps.log.warn("read_receipts_failed", { count: pending.length });
      return 0;
    }
    deps.store.markReceiptsSent(pending);
    deps.log.info("read_receipts_sent", { count: pending.length });
    return pending.length;
  }

  return {
    async refreshGroups() {
      const groups = await deps.listGroups();
      deps.store.upsertGroups(groups, deps.now());
      const selection = resolveSelectedGroups(deps.config().groups, groups);
      selected = selection.jids;
      deps.log.info("groups_refreshed", {
        total: groups.length,
        selected: selection.jids.size,
        unmatched: selection.unmatched.length,
        ambiguous: selection.ambiguous.length,
      });
      return selection;
    },

    async handleMessages(messages, source) {
      const result: IngestResult = { saved: 0, edited: 0, deleted: 0, skipped: 0 };
      const now = deps.now();
      for (const incoming of messages) {
        const event = normalizeMessage(incoming);
        if (event.type === "ignore") {
          result.skipped++;
          continue;
        }
        const groupJid = event.type === "message" ? event.message.groupJid : event.groupJid;
        if (!selected.has(groupJid)) {
          result.skipped++;
          continue;
        }
        if (event.type === "message") {
          const tooOld =
            source === "history" && !isWithinHistoryWindow(event.message.timestamp, now);
          if (!tooOld && deps.store.saveMessage(event.message, now)) result.saved++;
          else result.skipped++;
        } else if (event.type === "edit") {
          if (deps.store.applyEdit(groupJid, event.id, event.text, event.timestamp))
            result.edited++;
          else result.skipped++;
        } else if (deps.store.applyDelete(groupJid, event.id)) result.deleted++;
        else result.skipped++;
      }
      if (result.saved + result.edited + result.deleted > 0) {
        deps.log.info("messages_ingested", { source, ...result });
      }
      if (result.saved > 0 && deps.config().mark_as_read === "after_capture") {
        await flushReceipts();
      }
      return result;
    },

    flushReceipts,

    async resumeReceipts() {
      return deps.config().mark_as_read === "after_capture" ? flushReceipts() : 0;
    },

    selectedGroups() {
      return [...selected];
    },
  };
}
