import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig, type Config } from "../core/config.js";
import { zonedToEpoch } from "../core/time.js";
import { openStore, type Store } from "../store/store.js";
import type { Jobs } from "./jobs.js";
import { createScheduler } from "./scheduler.js";

const at = (time: string) => zonedToEpoch("2026-12-06", time, "Asia/Jerusalem");

describe("scheduler", () => {
  let store: Store;
  let config: Config;
  let now: number;
  let jobs: { [K in keyof Jobs]: ReturnType<typeof vi.fn> };
  const log = { info: vi.fn(), warn: vi.fn() };

  beforeEach(() => {
    store = openStore(":memory:");
    const r = parseConfig({});
    if (!r.ok) throw new Error("config");
    config = r.config;
    now = at("10:00");
    jobs = {
      urgentCheck: vi.fn(async () => {}),
      digest: vi.fn(async () => {}),
      flushOutbox: vi.fn(async () => 0),
      notifyRelink: vi.fn(async () => {}),
      connectionRestored: vi.fn(),
    };
  });
  afterEach(() => store.close());

  const scheduler = () =>
    createScheduler({
      store,
      config: () => config,
      now: () => now,
      jobs: jobs as unknown as Jobs,
      log,
    });

  it("records the first start and runs due jobs, flushing the outbox first", async () => {
    await scheduler().tick();
    expect(store.getState("first_started_at")).toBe(String(now));
    expect(jobs.flushOutbox).toHaveBeenCalledOnce();
    expect(jobs.urgentCheck).toHaveBeenCalledOnce();
    expect(jobs.digest).not.toHaveBeenCalled();
  });

  it("runs the digest when due", async () => {
    store.setState("first_started_at", String(at("09:00")));
    store.setState("last_urgent_check_at", String(at("20:30")));
    now = at("21:00");
    await scheduler().tick();
    expect(jobs.digest).toHaveBeenCalledWith("2026-12-06", "digest");
    expect(jobs.urgentCheck).not.toHaveBeenCalled();
  });

  it("never runs two ticks at the same time", async () => {
    let release: () => void = () => {};
    jobs.urgentCheck.mockImplementation(() => new Promise<void>((r) => (release = r)));
    const s = scheduler();
    const first = s.tick();
    await vi.waitFor(() => expect(jobs.urgentCheck).toHaveBeenCalledOnce());
    await s.tick();
    expect(jobs.urgentCheck).toHaveBeenCalledOnce();
    release();
    await first;
  });

  it("keeps going when a job throws", async () => {
    jobs.flushOutbox.mockRejectedValueOnce(new Error("boom"));
    await scheduler().tick();
    expect(log.warn).toHaveBeenCalledWith("job_failed", { job: "outbox", error: "Error" });
    expect(jobs.urgentCheck).toHaveBeenCalledOnce();
  });
});
