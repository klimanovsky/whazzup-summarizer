import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { describeRejection, installRejectionGuard } from "./rejections.js";

class FakeBoom extends Error {
  output = { statusCode: 428 };
}

describe("describeRejection", () => {
  it("names an error by its class and status code, never its message", () => {
    expect(describeRejection(new FakeBoom("secret text"))).toEqual({
      error: "FakeBoom",
      code: 428,
    });
    expect(describeRejection(new TypeError("secret text"))).toEqual({ error: "TypeError" });
  });

  it("reports a bare WebSocket close code as a number", () => {
    expect(describeRejection(1006)).toEqual({ error: "number", code: 1006 });
  });

  it("names any other value by its type only", () => {
    expect(describeRejection("secret text")).toEqual({ error: "string" });
    expect(describeRejection(undefined)).toEqual({ error: "undefined" });
    expect(describeRejection(null)).toEqual({ error: "null" });
    expect(describeRejection({ text: "secret" })).toEqual({ error: "object" });
  });
});

describe("installRejectionGuard", () => {
  it("logs an unhandled rejection as a warning instead of crashing", () => {
    const proc = new EventEmitter();
    const log = { info: vi.fn(), warn: vi.fn() };
    installRejectionGuard(proc, log);
    proc.emit("unhandledRejection", 1006);
    expect(log.warn).toHaveBeenCalledWith("unhandled_rejection", { error: "number", code: 1006 });
    expect(proc.listenerCount("unhandledRejection")).toBe(1);
  });
});
