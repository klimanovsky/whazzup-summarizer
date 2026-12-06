import { describe, expect, it } from "vitest";
import { checkBudget, costOf, isPricedModel, worstCaseCost } from "./budget.js";

describe("budget", () => {
  it("prices usage per model, including cache reads and writes", () => {
    expect(
      costOf("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 }),
    ).toBeCloseTo(0.6);
    expect(
      costOf("claude-sonnet-5-5", {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 1_000_000,
        cache_creation_input_tokens: 1_000_000,
      }),
    ).toBeCloseTo(0.1 + 2.5);
  });

  it("knows which models are priced", () => {
    expect(isPricedModel("claude-opus-5-5")).toBe(true);
    expect(isPricedModel("gpt-5")).toBe(false);
  });

  it("refuses to price an unknown model", () => {
    expect(() => costOf("mystery", { input_tokens: 1, output_tokens: 1 })).toThrow(/No price/);
  });

  it("computes the worst case of a call", () => {
    // every input token priced as a cache write (1.25x), plus the full output
    expect(worstCaseCost("claude-sonnet-5-5", 100_000, 4_000)).toBeCloseTo(0.25 + 0.04);
  });

  it("allows a call that fits the remaining budget and refuses one that does not", () => {
    expect(checkBudget({ spentToday: 0.3, dailyCap: 0.5, worstCase: 0.2 })).toEqual({
      allowed: true,
      remaining: expect.closeTo(0.2) as number,
    });
    expect(checkBudget({ spentToday: 0.31, dailyCap: 0.5, worstCase: 0.2 }).allowed).toBe(false);
  });
});
