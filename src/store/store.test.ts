import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoredMessage } from "../core/messages.js";
import { openStore, type Store } from "./store.js";

const GROUP = "1@g.us";
const NOW = 1_765_000_000;

function msg(id: string, extra: Partial<StoredMessage> = {}): StoredMessage {
  return {
    groupJid: GROUP,
    id,
    senderJid: "972500000001@s.whatsapp.net",
    senderName: "Alice",
    fromMe: false,
    timestamp: NOW,
    kind: "text",
    text: `text ${id}`,
    quotedId: null,
    ...extra,
  };
}

describe("store", () => {
  let store: Store;
  beforeEach(() => {
    store = openStore(":memory:");
  });
  afterEach(() => store.close());

  it("upserts and lists groups", () => {
    store.upsertGroups([{ jid: GROUP, name: "Old name" }], NOW);
    store.upsertGroups(
      [
        { jid: GROUP, name: "New name" },
        { jid: "2@g.us", name: "B" },
      ],
      NOW + 1,
    );
    expect(store.listGroups()).toEqual([
      { jid: GROUP, name: "New name" },
      { jid: "2@g.us", name: "B" },
    ]);
  });

  it("saves a message once and ignores repeated deliveries", () => {
    expect(store.saveMessage(msg("A"), NOW)).toBe(true);
    expect(store.saveMessage(msg("A", { text: "changed" }), NOW)).toBe(false);
    expect(store.messagesBetween(NOW - 1, NOW + 1)).toEqual([
      { ...msg("A"), editedAt: null, deleted: false },
    ]);
  });

  it("applies edits and deletions", () => {
    store.saveMessage(msg("A"), NOW);
    store.saveMessage(msg("B"), NOW);
    expect(store.applyEdit(GROUP, "A", "edited", NOW + 5)).toBe(true);
    expect(store.applyDelete(GROUP, "B")).toBe(true);
    expect(store.applyEdit(GROUP, "missing", "x", NOW)).toBe(false);
    expect(store.applyDelete(GROUP, "missing")).toBe(false);
    const [a, b] = store.messagesBetween(NOW - 1, NOW + 1);
    expect(a).toMatchObject({ id: "A", text: "edited", editedAt: NOW + 5, deleted: false });
    expect(b).toMatchObject({ id: "B", text: "", deleted: true });
  });

  it("returns messages in a time range ordered by time", () => {
    store.saveMessage(msg("late", { timestamp: NOW + 10 }), NOW);
    store.saveMessage(msg("early", { timestamp: NOW - 10 }), NOW);
    store.saveMessage(msg("outside", { timestamp: NOW + 100 }), NOW);
    expect(store.messagesBetween(NOW - 10, NOW + 10).map((m) => m.id)).toEqual(["early", "late"]);
  });

  it("tracks pending read receipts, excluding the owner's own messages", () => {
    store.saveMessage(msg("A"), NOW);
    store.saveMessage(msg("B", { senderJid: "972500000002@s.whatsapp.net" }), NOW);
    store.saveMessage(msg("MINE", { fromMe: true }), NOW);
    store.saveMessage(msg("OTHER", { groupJid: "2@g.us" }), NOW);
    expect(store.pendingReadReceipts([GROUP])).toEqual([
      { groupJid: GROUP, id: "A", senderJid: "972500000001@s.whatsapp.net" },
      { groupJid: GROUP, id: "B", senderJid: "972500000002@s.whatsapp.net" },
    ]);
    store.markReceiptsSent([{ groupJid: GROUP, id: "A" }]);
    expect(store.pendingReadReceipts([GROUP]).map((r) => r.id)).toEqual(["B"]);
    expect(store.pendingReadReceipts([])).toEqual([]);
  });

  it("keeps data across reopening a file database", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const path = join(mkdtempSync(join(tmpdir(), "wad-")), "db.sqlite");
    const first = openStore(path);
    first.saveMessage(msg("A"), NOW);
    first.close();
    const second = openStore(path);
    expect(second.messagesBetween(NOW, NOW).map((m) => m.id)).toEqual(["A"]);
    second.close();
  });
});

describe("store: jobs, spend, alerts, state, triage", () => {
  let store: Store;
  beforeEach(() => {
    store = openStore(":memory:");
  });
  afterEach(() => store.close());

  it("records job runs per date", () => {
    expect(store.lastRun("digest", "2026-12-06")).toBeNull();
    store.recordRun("digest", "2026-12-06", NOW);
    store.recordRun("digest", "2026-12-06", NOW + 5);
    expect(store.lastRun("digest", "2026-12-06")).toBe(NOW + 5);
    expect(store.lastRun("followup", "2026-12-06")).toBeNull();
  });

  it("sums spend per local date", () => {
    store.addSpend({
      date: "2026-12-06",
      model: "claude-haiku-5-5",
      purpose: "urgent",
      usd: 0.01,
      at: NOW,
    });
    store.addSpend({
      date: "2026-12-06",
      model: "claude-sonnet-5-5",
      purpose: "digest",
      usd: 0.1,
      at: NOW,
    });
    store.addSpend({
      date: "2026-12-05",
      model: "claude-haiku-5-5",
      purpose: "urgent",
      usd: 1,
      at: NOW,
    });
    expect(store.spentOn("2026-12-06")).toBeCloseTo(0.11);
    expect(store.spentOn("2026-12-07")).toBe(0);
  });

  it("remembers sent alerts", () => {
    expect(store.alertSent("fp1")).toBe(false);
    store.recordAlert("fp1", "Permission slip", NOW);
    expect(store.alertSent("fp1")).toBe(true);
    store.recordAlert("fp2", "Old", NOW - 100);
    expect(store.recentAlerts(NOW - 10)).toEqual(["Permission slip"]);
  });

  it("stores key-value state", () => {
    expect(store.getState("first_started_at")).toBeNull();
    store.setState("first_started_at", "123");
    store.setState("first_started_at", "456");
    expect(store.getState("first_started_at")).toBe("456");
  });

  it("tracks which messages were triaged", () => {
    store.saveMessage(msg("A"), NOW);
    store.saveMessage(msg("B"), NOW);
    store.saveMessage(msg("C", { groupJid: "2@g.us" }), NOW);
    expect(store.untriagedMessages([GROUP]).map((m) => m.id)).toEqual(["A", "B"]);
    store.markTriaged([{ groupJid: GROUP, id: "A" }]);
    expect(store.untriagedMessages([GROUP]).map((m) => m.id)).toEqual(["B"]);
    expect(store.untriagedMessages([])).toEqual([]);
  });
});
