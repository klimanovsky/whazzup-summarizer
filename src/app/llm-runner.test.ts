import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { parseConfig, type Config } from "../core/config.js";
import { zonedToEpoch } from "../core/time.js";
import type { LlmClient } from "../llm/client.js";
import { openStore, type Store } from "../store/store.js";
import { createLlmRunner } from "./llm-runner.js";

const NOW = zonedToEpoch("2026-12-06", "10:00", "Asia/Jerusalem");
const schema = z.object({ ok: z.boolean() });
const request = {
  model: "claude-haiku-5-5" as const,
  system: "sys",
  user: "user",
  schema,
  maxTokens: 1000,
  effort: "low" as const,
};

function fakeClient(overrides: Partial<LlmClient> = {}): LlmClient {
  return {
    countTokens: vi.fn(async () => 10_000),
    complete: vi.fn(async () => ({
      data: { ok: true } as never,
      usage: { input_tokens: 10_000, output_tokens: 500 },
      stopReason: "end_turn",
    })),
    ...overrides,
  };
}

describe("LLM runner with budget guard", () => {
  let store: Store;
  let config: Config;
  const log = { info: vi.fn(), warn: vi.fn() };

  beforeEach(() => {
    store = openStore(":memory:");
    const r = parseConfig({ budget: { daily_usd: 0.5 } });
    if (!r.ok) throw new Error("config");
    config = r.config;
    log.info.mockClear();
    log.warn.mockClear();
  });
  afterEach(() => store.close());

  const runner = (client: LlmClient) =>
    createLlmRunner({ client, store, config: () => config, now: () => NOW, log });

  it("runs the call and records its cost under the local date", async () => {
    const client = fakeClient();
    const result = await runner(client).run("urgent", request);
    expect(result).toEqual({ ok: true, data: { ok: true } });
    // 10k input * $0.10/M + 500 output * $0.50/M
    expect(store.spentOn("2026-12-06")).toBeCloseTo(0.001 + 0.00025);
    expect(log.info).toHaveBeenCalledWith(
      "llm_call",
      expect.objectContaining({ purpose: "urgent" }),
    );
  });

  it("refuses a call whose worst case would exceed today's budget, without calling the model", async () => {
    store.addSpend({
      date: "2026-12-06",
      model: "claude-haiku-5-5",
      purpose: "x",
      usd: 0.4999,
      at: NOW,
    });
    const client = fakeClient();
    const result = await runner(client).run("urgent", request);
    expect(result).toEqual({ ok: false, reason: "budget" });
    expect(client.complete).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith("llm_budget_refused", expect.any(Object));
  });

  it("does not count yesterday's spend", async () => {
    store.addSpend({
      date: "2026-12-05",
      model: "claude-haiku-5-5",
      purpose: "x",
      usd: 0.5,
      at: NOW,
    });
    expect((await runner(fakeClient()).run("urgent", request)).ok).toBe(true);
  });

  it("records cost even when the model refuses or returns unusable output", async () => {
    const refusal = fakeClient({
      complete: vi.fn(async () => ({
        data: null,
        usage: { input_tokens: 1000, output_tokens: 10 },
        stopReason: "refusal",
      })),
    });
    expect(await runner(refusal).run("digest", request)).toEqual({ ok: false, reason: "refusal" });
    const invalid = fakeClient({
      complete: vi.fn(async () => ({
        data: null,
        usage: { input_tokens: 1000, output_tokens: 10 },
        stopReason: "end_turn",
      })),
    });
    expect(await runner(invalid).run("digest", request)).toEqual({ ok: false, reason: "invalid" });
    expect(store.spentOn("2026-12-06")).toBeGreaterThan(0);
  });

  it("reports API errors without logging their messages", async () => {
    const failing = fakeClient({
      complete: vi.fn(async () => {
        throw new Error("contains user text");
      }),
    });
    expect(await runner(failing).run("digest", request)).toEqual({ ok: false, reason: "error" });
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("user text");
  });

  it("reports token counting failures as errors", async () => {
    const failing = fakeClient({
      countTokens: vi.fn(async () => {
        throw new Error("network");
      }),
    });
    expect(await runner(failing).run("digest", request)).toEqual({ ok: false, reason: "error" });
  });
});
