import { describe, expect, it } from "vitest";
import { addDays, localParts, zonedToEpoch } from "./time.js";

const TZ = "Asia/Jerusalem";

describe("time helpers", () => {
  it("gives the local date and minute of day", () => {
    // 2026-12-06 19:30 UTC = 21:30 in Israel (UTC+2 in winter)
    const t = Date.UTC(2026, 11, 6, 19, 30) / 1000;
    expect(localParts(t, TZ)).toEqual({ date: "2026-12-06", minutes: 21 * 60 + 30 });
  });

  it("handles a local date that differs from the UTC date", () => {
    const t = Date.UTC(2026, 11, 6, 22, 30) / 1000; // 00:30 on Dec 7 in Israel
    expect(localParts(t, TZ)).toEqual({ date: "2026-12-07", minutes: 30 });
  });

  it("converts local date and time to epoch seconds, in winter and summer time", () => {
    expect(zonedToEpoch("2026-12-06", "21:00", TZ)).toBe(Date.UTC(2026, 11, 6, 19, 0) / 1000);
    expect(zonedToEpoch("2026-07-01", "21:00", TZ)).toBe(Date.UTC(2026, 6, 1, 18, 0) / 1000);
  });

  it("round-trips across timezones", () => {
    for (const tz of ["UTC", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"]) {
      const epoch = zonedToEpoch("2026-03-15", "07:45", tz);
      expect(localParts(epoch, tz)).toEqual({ date: "2026-03-15", minutes: 7 * 60 + 45 });
    }
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
