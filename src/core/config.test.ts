import { describe, expect, it } from "vitest";
import { parseConfig } from "./config.js";

describe("parseConfig", () => {
  it("applies the defaults from SPEC §3 to an empty config", () => {
    const result = parseConfig({});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config).toEqual({
      groups: [],
      language: "ru",
      timezone: "Asia/Jerusalem",
      digest_time: "21:00",
      followup_time: "23:00",
      urgent_check_interval_minutes: 60,
      urgent_window: { start: "07:00", end: "23:00" },
      mark_as_read: "after_capture",
      email: {},
      models: { triage: "claude-haiku-5-5", digest: "claude-sonnet-5-5" },
      budget: { daily_usd: 0.5 },
    });
  });

  it("accepts a fully specified config", () => {
    const result = parseConfig({
      groups: ["Class 3B parents"],
      language: "en",
      timezone: "Europe/Berlin",
      digest_time: "22:00",
      followup_time: "off",
      urgent_check_interval_minutes: 30,
      urgent_window: { start: "08:00", end: "21:30" },
      mark_as_read: "never",
      email: { to: "parent@example.com" },
      models: { triage: "claude-haiku-5-5", digest: "claude-haiku-5-5" },
      budget: { daily_usd: 0.2 },
    });
    expect(result.ok).toBe(true);
  });

  it.each([
    ["unknown timezone", { timezone: "Mars/Olympus" }, "timezone"],
    ["malformed time", { digest_time: "9pm" }, "digest_time"],
    ["hour out of range", { digest_time: "24:00" }, "digest_time"],
    ["follow-up before digest", { digest_time: "22:00", followup_time: "21:00" }, "followup_time"],
    ["interval too short", { urgent_check_interval_minutes: 5 }, "urgent_check_interval_minutes"],
    [
      "window end before start",
      { urgent_window: { start: "20:00", end: "07:00" } },
      "urgent_window",
    ],
    ["bad mark_as_read option", { mark_as_read: "sometimes" }, "mark_as_read"],
    ["invalid email", { email: { to: "not-an-email" } }, "email.to"],
    ["zero budget", { budget: { daily_usd: 0 } }, "budget.daily_usd"],
    ["budget above safety ceiling", { budget: { daily_usd: 50 } }, "budget.daily_usd"],
    ["unknown key (typo protection)", { digets_time: "21:00" }, ""],
  ])("rejects %s", (_name, input, path) => {
    const result = parseConfig(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.path === path)).toBe(true);
  });

  it("rejects a non-object input", () => {
    expect(parseConfig("hello").ok).toBe(false);
  });
});

describe("parseConfig: models", () => {
  it("rejects a model without a known price (cost safety)", () => {
    const r = parseConfig({ models: { triage: "some-other-model", digest: "claude-sonnet-5-5" } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.path === "models.triage")).toBe(true);
  });
});
