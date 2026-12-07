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

/**
 * The Telegram adapter (ADR 0002) calls the Bot API method named `sendMessage`. It is the only
 * file allowed to contain that name, and the test below keeps it away from WhatsApp code.
 */
const TELEGRAM_ADAPTER = join("src", "notify", "telegram.ts");
const TELEGRAM_ONLY_CALLS = ["sendMessage"];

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
      const allowed = relative(ROOT, f) === TELEGRAM_ADAPTER ? TELEGRAM_ONLY_CALLS : [];
      return FORBIDDEN_CALLS.filter((call) => !allowed.includes(call))
        .filter((call) => text.includes(call))
        .map((call) => `${relative(ROOT, f)}: ${call}`);
    });
    expect(offenders).toEqual([]);
  });

  it("keeps the Telegram adapter away from WhatsApp: it imports only core code and Node built-ins", () => {
    const text = readFileSync(join(ROOT, TELEGRAM_ADAPTER), "utf8");
    const imports = [...text.matchAll(/(?:\bfrom|\bimport\s*\(?)\s*["']([^"']+)["']/g)].map(
      (m) => m[1],
    );
    expect(imports.length).toBeGreaterThan(0);
    const offenders = imports.filter((i) => !i?.startsWith("../core/") && !i?.startsWith("node:"));
    expect(offenders).toEqual([]);
  });
});
