import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { parseConfig, type Config } from "../core/config.js";
import type { IncomingMessage } from "../core/messages.js";
import { openStore, type PendingReceipt, type Store } from "../store/store.js";
import { createIngest } from "./ingest.js";

const NOW = 1_765_000_000;
const SELECTED = "1@g.us";
const OTHER = "2@g.us";

function config(overrides: Record<string, unknown> = {}): Config {
  const r = parseConfig({ groups: ["Class 3B"], ...overrides });
  if (!r.ok) throw new Error("bad test config");
  return r.config;
}

function text(id: string, group = SELECTED, ts = NOW, fromMe = false): IncomingMessage {
  return {
    key: { remoteJid: group, id, fromMe, participant: "a@lid" },
    message: { conversation: `hello ${id}` },
    messageTimestamp: ts,
    pushName: "Alice",
  };
}

describe("ingest", () => {
  let store: Store;
  let markRead: Mock<(keys: PendingReceipt[]) => Promise<void>>;
  let cfg: Config;
  const log = { info: vi.fn(), warn: vi.fn() };

  function ingest() {
    return createIngest({
      store,
      markRead,
      listGroups: async () => [
        { jid: SELECTED, name: "Class 3B" },
        { jid: OTHER, name: "Football" },
      ],
      config: () => cfg,
      now: () => NOW,
      log,
    });
  }

  beforeEach(() => {
    store = openStore(":memory:");
    markRead = vi.fn<(keys: PendingReceipt[]) => Promise<void>>(async () => {});
    cfg = config();
  });
  afterEach(() => store.close());

  it("stores nothing before the group list is known", async () => {
    const i = ingest();
    const result = await i.handleMessages([text("A")], "live");
    expect(result.saved).toBe(0);
  });

  it("stores messages of selected groups only and records groups", async () => {
    const i = ingest();
    const selection = await i.refreshGroups();
    expect([...selection.jids]).toEqual([SELECTED]);
    expect(store.listGroups()).toHaveLength(2);
    const result = await i.handleMessages([text("A"), text("B", OTHER)], "live");
    expect(result).toEqual({ saved: 1, edited: 0, deleted: 0, skipped: 1 });
    expect(store.messagesBetween(0, NOW).map((m) => m.id)).toEqual(["A"]);
  });

  it("exposes the selected group ids", async () => {
    const i = ingest();
    expect(i.selectedGroups()).toEqual([]);
    await i.refreshGroups();
    expect(i.selectedGroups()).toEqual([SELECTED]);
  });

  it("ignores duplicates", async () => {
    const i = ingest();
    await i.refreshGroups();
    await i.handleMessages([text("A")], "live");
    const again = await i.handleMessages([text("A")], "live");
    expect(again.saved).toBe(0);
  });

  it("keeps only the last 24 hours of history but all late live messages", async () => {
    const i = ingest();
    await i.refreshGroups();
    const old = NOW - 25 * 3600;
    const h = await i.handleMessages([text("OLD", SELECTED, old), text("NEW")], "history");
    expect(h.saved).toBe(1);
    const live = await i.handleMessages([text("LATE", SELECTED, old)], "live");
    expect(live.saved).toBe(1);
  });

  it("applies edits and deletions in selected groups", async () => {
    const i = ingest();
    await i.refreshGroups();
    await i.handleMessages([text("A"), text("B")], "live");
    const result = await i.handleMessages(
      [
        {
          key: { remoteJid: SELECTED, id: "E1" },
          message: {
            protocolMessage: { type: 14, key: { id: "A" }, editedMessage: { conversation: "new" } },
          },
          messageTimestamp: NOW + 1,
        },
        {
          key: { remoteJid: SELECTED, id: "D1" },
          message: { protocolMessage: { type: 0, key: { id: "B" } } },
        },
      ],
      "live",
    );
    expect(result).toEqual({ saved: 0, edited: 1, deleted: 1, skipped: 0 });
  });

  it("marks stored messages read right away with after_capture, never own messages", async () => {
    const i = ingest();
    await i.refreshGroups();
    await i.handleMessages([text("A"), text("MINE", SELECTED, NOW, true)], "live");
    expect(markRead).toHaveBeenCalledWith([{ groupJid: SELECTED, id: "A", senderJid: "a@lid" }]);
    expect(store.pendingReadReceipts([SELECTED])).toEqual([]);
  });

  it.each(["after_digest", "never"])("does not mark read on capture with %s", async (mode) => {
    cfg = config({ mark_as_read: mode });
    const i = ingest();
    await i.refreshGroups();
    await i.handleMessages([text("A")], "live");
    expect(markRead).not.toHaveBeenCalled();
  });

  it("keeps receipts pending when sending fails and retries on the next flush", async () => {
    markRead.mockRejectedValueOnce(new Error("offline"));
    const i = ingest();
    await i.refreshGroups();
    await i.handleMessages([text("A")], "live");
    expect(store.pendingReadReceipts([SELECTED])).toHaveLength(1);
    expect(log.warn).toHaveBeenCalledWith("read_receipts_failed", { count: 1 });
    expect(await i.flushReceipts()).toBe(1);
    expect(store.pendingReadReceipts([SELECTED])).toEqual([]);
  });

  it("on reconnect retries receipts that failed earlier with after_capture", async () => {
    markRead.mockRejectedValueOnce(new Error("offline"));
    const i = ingest();
    await i.refreshGroups();
    await i.handleMessages([text("A")], "live");
    expect(await i.resumeReceipts()).toBe(1);
    expect(store.pendingReadReceipts([SELECTED])).toEqual([]);
  });

  it.each(["after_digest", "never"])(
    "on reconnect marks nothing read with %s (SPEC §4.3)",
    async (mode) => {
      cfg = config({ mark_as_read: mode });
      const i = ingest();
      await i.refreshGroups();
      await i.handleMessages([text("A")], "live");
      expect(await i.resumeReceipts()).toBe(0);
      expect(markRead).not.toHaveBeenCalled();
      expect(store.pendingReadReceipts([SELECTED])).toHaveLength(1);
    },
  );

  it("flushes nothing when there is nothing pending", async () => {
    const i = ingest();
    await i.refreshGroups();
    expect(await i.flushReceipts()).toBe(0);
    expect(markRead).not.toHaveBeenCalled();
  });

  it("never logs message text", async () => {
    const i = ingest();
    await i.refreshGroups();
    await i.handleMessages([text("A")], "live");
    const logged = JSON.stringify([...log.info.mock.calls, ...log.warn.mock.calls]);
    expect(logged).not.toContain("hello");
  });
});
