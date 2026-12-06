/**
 * Guardrail (SPEC §2.1, ADR 0001): the WhatsApp connection is read-only.
 * Never weaken these checks. See CLAUDE.md.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const SRC = join(ROOT, "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|js|mjs|cjs)$/.test(name) && !name.endsWith(".test.ts") ? [full] : [];
  });
}

const FORBIDDEN_CALLS = [
  "sendMessage",
  "relayMessage",
  "sendReceipt(",
  "groupCreate",
  "groupLeave",
  "groupUpdateSubject",
  "groupUpdateDescription",
  "groupParticipantsUpdate",
  "groupSettingUpdate",
  "groupInviteCode",
  "groupAcceptInvite",
  "updateProfile",
  "updateBlockStatus",
  "chatModify",
  "sendPresenceUpdate('available'",
  'sendPresenceUpdate("available"',
  "sendPresenceUpdate('composing'",
  'sendPresenceUpdate("composing"',
];

const BAILEYS_IMPORT =
  /from\s+["'](baileys|@whiskeysockets\/[^"']+)["']|require\(\s*["'](baileys|@whiskeysockets\/[^"']+)["']\s*\)|import\(\s*["'](baileys|@whiskeysockets\/[^"']+)["']\s*\)/;

describe("read-only WhatsApp guard", () => {
  const files = sourceFiles(SRC);

  it("finds source files to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("allows Baileys imports only inside src/wa/", () => {
    const offenders = files
      .filter((f) => !relative(SRC, f).startsWith(`wa${sep}`))
      .filter((f) => BAILEYS_IMPORT.test(readFileSync(f, "utf8")))
      .map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it("never uses WhatsApp methods that send or modify anything", () => {
    const offenders = files.flatMap((f) => {
      const text = readFileSync(f, "utf8");
      return FORBIDDEN_CALLS.filter((call) => text.includes(call)).map(
        (call) => `${relative(ROOT, f)}: ${call}`,
      );
    });
    expect(offenders).toEqual([]);
  });
});
