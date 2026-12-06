import { describe, expect, it } from "vitest";
import { parseConfig, type Config } from "./config.js";
import { dueJobs, type RunLookup } from "./schedule.js";
import { zonedToEpoch } from "./time.js";

const TZ = "Asia/Jerusalem";
const at = (date: string, time: string) => zonedToEpoch(date, time, TZ);
const STARTED = at("2026-12-01", "12:00");

function cfg(overrides: Record<string, unknown> = {}): Config {
  const r = parseConfig(overrides);
  if (!r.ok) throw new Error("bad config");
  return r.config;
}

function runs(entries: Record<string, number> = {}): RunLookup {
  return (job, date) => entries[`${job}:${date}`] ?? null;
}

function jobs(now: number, lookup = runs(), lastUrgentCheckAt: number | null = null, c = cfg()) {
  return dueJobs({ now, config: c, firstStartedAt: STARTED, lastRun: lookup, lastUrgentCheckAt });
}

describe("dueJobs: digest", () => {
  it("is not due before digest time", () => {
    expect(jobs(at("2026-12-06", "20:59"), runs({ "digest:2026-12-05": 1 }))).not.toContainEqual(
      expect.objectContaining({ job: "digest" }),
    );
  });

  it("is due at digest time and only once", () => {
    const now = at("2026-12-06", "21:00");
    expect(jobs(now)).toContainEqual({ job: "digest", date: "2026-12-06" });
    expect(jobs(now, runs({ "digest:2026-12-06": now }))).not.toContainEqual(
      expect.objectContaining({ job: "digest" }),
    );
  });

  it("catches up a missed digest the next morning, as yesterday's", () => {
    expect(jobs(at("2026-12-07", "07:00"))).toContainEqual({ job: "digest", date: "2026-12-06" });
  });

  it("respects a custom digest time", () => {
    const c = cfg({ digest_time: "22:00" });
    expect(jobs(at("2026-12-06", "21:30"), runs({ "digest:2026-12-05": 1 }), null, c)).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ job: "digest" })]),
    );
    expect(jobs(at("2026-12-06", "22:00"), runs(), null, c)).toContainEqual({
      job: "digest",
      date: "2026-12-06",
    });
  });

  it("never sends digests for times before the service first started", () => {
    const r = dueJobs({
      now: at("2026-12-06", "10:00"),
      config: cfg(),
      firstStartedAt: at("2026-12-06", "09:00"),
      lastRun: runs(),
      lastUrgentCheckAt: null,
    });
    expect(r).not.toContainEqual(expect.objectContaining({ job: "digest" }));
  });
});

describe("dueJobs: follow-up", () => {
  const digestRan = at("2026-12-06", "21:01");

  it("is due after its digest ran and follow-up time passed", () => {
    const now = at("2026-12-06", "23:00");
    expect(jobs(now, runs({ "digest:2026-12-06": digestRan }))).toContainEqual({
      job: "followup",
      date: "2026-12-06",
    });
  });

  it("is not due before follow-up time, without a digest, or twice", () => {
    expect(
      jobs(at("2026-12-06", "22:59"), runs({ "digest:2026-12-06": digestRan })),
    ).not.toContainEqual(expect.objectContaining({ job: "followup" }));
    expect(jobs(at("2026-12-06", "23:00"), runs({ "digest:2026-12-05": 1 }))).not.toContainEqual(
      expect.objectContaining({ job: "followup" }),
    );
    expect(
      jobs(
        at("2026-12-06", "23:30"),
        runs({ "digest:2026-12-06": digestRan, "followup:2026-12-06": at("2026-12-06", "23:00") }),
      ),
    ).not.toContainEqual(expect.objectContaining({ job: "followup" }));
  });

  it("is skipped when the digest itself ran after follow-up time", () => {
    const late = at("2026-12-07", "07:00");
    expect(jobs(at("2026-12-07", "07:01"), runs({ "digest:2026-12-06": late }))).not.toContainEqual(
      expect.objectContaining({ job: "followup" }),
    );
  });

  it("catches up a missed follow-up after midnight", () => {
    expect(
      jobs(at("2026-12-07", "00:30"), runs({ "digest:2026-12-06": digestRan })),
    ).toContainEqual({ job: "followup", date: "2026-12-06" });
  });

  it("is never due when switched off", () => {
    const c = cfg({ followup_time: "off" });
    expect(
      jobs(at("2026-12-06", "23:30"), runs({ "digest:2026-12-06": digestRan }), null, c),
    ).not.toContainEqual(expect.objectContaining({ job: "followup" }));
  });
});

describe("dueJobs: urgent check", () => {
  const quiet = runs({ "digest:2026-12-05": 1, "followup:2026-12-05": 1 });

  it("is due inside the window when the interval has passed", () => {
    const now = at("2026-12-06", "10:00");
    expect(jobs(now, quiet, now - 3600)).toEqual([{ job: "urgent" }]);
    expect(jobs(now, quiet, null)).toEqual([{ job: "urgent" }]);
  });

  it("waits for the interval", () => {
    const now = at("2026-12-06", "10:00");
    expect(jobs(now, quiet, now - 3599)).toEqual([]);
  });

  it("does not run outside the window and runs as soon as it opens", () => {
    expect(jobs(at("2026-12-06", "06:59"), quiet, null)).toEqual([]);
    expect(
      jobs(
        at("2026-12-06", "23:00"),
        runs({ "digest:2026-12-06": 1, "followup:2026-12-06": 1 }),
        null,
      ),
    ).toEqual([]);
    expect(jobs(at("2026-12-06", "07:00"), quiet, at("2026-12-05", "22:59"))).toEqual([
      { job: "urgent" },
    ]);
  });
});
