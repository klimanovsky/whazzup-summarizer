import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig, type Config } from "../core/config.js";
import type { StoredMessage } from "../core/messages.js";
import type { DigestResult, TriageResult } from "../core/prompts.js";
import type { Email } from "../core/render.js";
import { zonedToEpoch } from "../core/time.js";
import type { Mailer } from "../mail/mailer.js";
import { openStore, type Store } from "../store/store.js";
import { createJobs } from "./jobs.js";
import type { LlmOutcome, LlmRunner } from "./llm-runner.js";

const TZ = "Asia/Jerusalem";
const G = "1@g.us";
const at = (time: string, date = "2026-12-06") => zonedToEpoch(date, time, TZ);

function msg(id: string, ts: number, extra: Partial<StoredMessage> = {}): StoredMessage {
  return {
    groupJid: G,
    id,
    senderJid: "a@lid",
    senderName: "Dana",
    fromMe: false,
    timestamp: ts,
    kind: "text",
    text: `text ${id}`,
    quotedId: null,
    ...extra,
  };
}

const urgentItem = {
  group: "Class 3B",
  title: "Sign permission",
  action: "Sign and send",
  deadline: "2026-12-07",
  urgency: "urgent" as const,
  source_message_ids: ["A"],
};

const digestResult: DigestResult = {
  action_items: [{ ...urgentItem }],
  groups: [{ group: "Class 3B", summary: "Zoo trip", highlights: [] }],
  nothing_important: false,
};

describe("jobs", () => {
  let store: Store;
  let config: Config;
  let now: number;
  let sent: Email[];
  let mailer: Mailer & { send: ReturnType<typeof vi.fn> };
  let llmRun: ReturnType<typeof vi.fn>;
  let flushReceipts: ReturnType<typeof vi.fn>;
  const log = { info: vi.fn(), warn: vi.fn() };

  function setOutcome(outcome: LlmOutcome<unknown>) {
    llmRun.mockResolvedValue(outcome);
  }

  function jobs() {
    const llm: LlmRunner = { run: llmRun as LlmRunner["run"] };
    return createJobs({
      store,
      llm,
      mailer,
      config: () => config,
      now: () => now,
      log,
      selectedGroups: () => [G],
      flushReceipts: flushReceipts as () => Promise<number>,
    });
  }

  beforeEach(() => {
    store = openStore(":memory:");
    store.upsertGroups([{ jid: G, name: "Class 3B" }], 0);
    const r = parseConfig({ groups: ["Class 3B"] });
    if (!r.ok) throw new Error("config");
    config = r.config;
    now = at("10:00");
    sent = [];
    mailer = {
      send: vi.fn(async (e: Email) => {
        sent.push(e);
      }),
    };
    llmRun = vi.fn();
    flushReceipts = vi.fn(async () => 0);
    log.info.mockClear();
    log.warn.mockClear();
  });
  afterEach(() => store.close());

  describe("urgent check", () => {
    it("does nothing and costs nothing without new messages, but records the check", async () => {
      await jobs().urgentCheck();
      expect(llmRun).not.toHaveBeenCalled();
      expect(store.getState("last_urgent_check_at")).toBe(String(now));
    });

    it("emails urgent items once and marks messages as triaged", async () => {
      store.saveMessage(msg("A", at("09:30")), now);
      setOutcome({
        ok: true,
        data: {
          items: [urgentItem, { ...urgentItem, urgency: "normal", title: "Later" }],
        } satisfies TriageResult,
      });
      await jobs().urgentCheck();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.subject).toBe("[URGENT] 2026-12-06 · Class 3B");
      expect(sent[0]?.text).not.toContain("Later");
      expect(store.untriagedMessages([G])).toEqual([]);
      const call = llmRun.mock.calls[0];
      expect(call?.[0]).toBe("urgent");
      expect(call?.[1]).toMatchObject({ model: "claude-haiku-5-5", effort: "low" });

      store.saveMessage(msg("B", at("10:30")), now);
      now = at("11:00");
      await jobs().urgentCheck();
      expect(sent).toHaveLength(1);
      expect(llmRun.mock.calls[1]?.[1].user).toContain("Sign permission");
    });

    it("sends no email when nothing is urgent", async () => {
      store.saveMessage(msg("A", at("09:30")), now);
      setOutcome({ ok: true, data: { items: [] } });
      await jobs().urgentCheck();
      expect(sent).toEqual([]);
      expect(store.untriagedMessages([G])).toEqual([]);
    });

    it("keeps messages for the next check when the budget refuses, and notifies once a day", async () => {
      store.saveMessage(msg("A", at("09:30")), now);
      setOutcome({ ok: false, reason: "budget" });
      await jobs().urgentCheck();
      await jobs().urgentCheck();
      expect(store.untriagedMessages([G])).toHaveLength(1);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.subject).toMatch(/^\[Action needed\] 2026-12-06 · /);
    });

    it("gives up on messages the model refuses, so they are not retried forever", async () => {
      store.saveMessage(msg("A", at("09:30")), now);
      setOutcome({ ok: false, reason: "refusal" });
      await jobs().urgentCheck();
      expect(store.untriagedMessages([G])).toEqual([]);
    });

    it("retries messages after an API error", async () => {
      store.saveMessage(msg("A", at("09:30")), now);
      setOutcome({ ok: false, reason: "error" });
      await jobs().urgentCheck();
      expect(store.untriagedMessages([G])).toHaveLength(1);
    });
  });

  describe("digest and follow-up", () => {
    beforeEach(() => {
      now = at("21:00");
    });

    it("summarizes the last 24 hours on the first digest and records the run", async () => {
      store.saveMessage(msg("OLD", at("20:00", "2026-12-05")), now);
      store.saveMessage(msg("A", at("09:00")), now);
      setOutcome({ ok: true, data: digestResult });
      await jobs().digest("2026-12-06", "digest");
      const request = llmRun.mock.calls[0]?.[1];
      expect(request).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium" });
      expect(request.user).toContain("text A");
      expect(request.user).not.toContain("text OLD");
      expect(sent[0]?.subject).toBe("[Digest] 2026-12-06 · 1 action item(s)");
      expect(store.lastRun("digest", "2026-12-06")).toBe(now);
    });

    it("covers only messages since the previous digest", async () => {
      store.saveMessage(msg("A", at("09:00")), now);
      setOutcome({ ok: true, data: digestResult });
      await jobs().digest("2026-12-06", "digest");
      store.saveMessage(msg("B", at("22:00")), now);
      now = at("23:00");
      setOutcome({ ok: true, data: digestResult });
      await jobs().digest("2026-12-06", "followup");
      const followup = llmRun.mock.calls[1]?.[1];
      expect(followup.user).toContain("text B");
      expect(followup.user).not.toContain("text A");
      expect(sent[1]?.subject).toMatch(/^\[Follow-up\]/);
    });

    it("sends a short 'nothing new' digest without calling the model", async () => {
      await jobs().digest("2026-12-06", "digest");
      expect(llmRun).not.toHaveBeenCalled();
      expect(sent[0]?.subject).toBe("[Digest] 2026-12-06 · nothing new");
    });

    it("sends no follow-up when there is nothing new or nothing important", async () => {
      await jobs().digest("2026-12-06", "followup");
      store.saveMessage(msg("B", at("22:00")), now);
      now = at("23:00");
      setOutcome({ ok: true, data: { action_items: [], groups: [], nothing_important: true } });
      await jobs().digest("2026-12-06", "followup");
      expect(sent).toEqual([]);
      expect(store.lastRun("followup", "2026-12-06")).toBe(now);
    });

    it("still sends something and records the run when the model fails, so it never loops", async () => {
      store.saveMessage(msg("A", at("09:00")), now);
      setOutcome({ ok: false, reason: "invalid" });
      await jobs().digest("2026-12-06", "digest");
      expect(sent[0]?.text).toContain("1");
      expect(store.lastRun("digest", "2026-12-06")).toBe(now);
    });

    it("marks messages read after the digest when configured", async () => {
      const r = parseConfig({ groups: ["Class 3B"], mark_as_read: "after_digest" });
      if (!r.ok) throw new Error("config");
      config = r.config;
      await jobs().digest("2026-12-06", "digest");
      expect(flushReceipts).toHaveBeenCalledOnce();
    });

    it("does not mark read after the digest by default", async () => {
      await jobs().digest("2026-12-06", "digest");
      expect(flushReceipts).not.toHaveBeenCalled();
    });
  });

  describe("outbox", () => {
    it("queues emails that fail to send and delivers them later", async () => {
      mailer.send.mockRejectedValueOnce(new Error("smtp down"));
      now = at("21:00");
      await jobs().digest("2026-12-06", "digest");
      expect(sent).toEqual([]);
      expect(log.warn).toHaveBeenCalledWith("email_queued", { pending: 1 });
      expect(await jobs().flushOutbox()).toBe(1);
      expect(sent).toHaveLength(1);
      expect(await jobs().flushOutbox()).toBe(0);
    });

    it("keeps the queue when delivery fails again", async () => {
      mailer.send.mockRejectedValue(new Error("smtp down"));
      await jobs().notifyRelink();
      expect(await jobs().flushOutbox()).toBe(0);
      mailer.send.mockResolvedValue(undefined);
      expect(await jobs().flushOutbox()).toBe(1);
    });
  });

  describe("re-link notice", () => {
    it("is sent once until the connection is open again", async () => {
      await jobs().notifyRelink();
      await jobs().notifyRelink();
      expect(sent).toHaveLength(1);
      jobs().connectionRestored();
      await jobs().notifyRelink();
      expect(sent).toHaveLength(2);
    });
  });
});
