/**
 * Guardrail (SPEC §4.7, CLAUDE.md guardrail 6): every model call goes through the budget guard.
 * Only src/llm/ may use the Anthropic SDK, and only src/app/llm-runner.ts may call `complete(`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const SRC = join(ROOT, "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.ts$/.test(name) && !name.endsWith(".test.ts") ? [full] : [];
  });
}

const files = sourceFiles(SRC).map((f) => ({
  path: relative(ROOT, f),
  text: readFileSync(f, "utf8"),
}));

describe("budget guard", () => {
  it("uses the Anthropic SDK only inside src/llm/", () => {
    const offenders = files
      .filter((f) => !f.path.startsWith("src/llm/"))
      .filter((f) => f.text.includes("@anthropic-ai/sdk"))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("calls the model only from the budgeted runner", () => {
    const offenders = files
      .filter((f) => !f.path.startsWith("src/llm/") && f.path !== "src/app/llm-runner.ts")
      .filter((f) => /\.complete\(/.test(f.text))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });
});
