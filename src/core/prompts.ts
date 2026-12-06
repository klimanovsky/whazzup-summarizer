/**
 * Prompts and expected result shapes for urgent triage and digests (SPEC §4.4, §4.5). Pure.
 *
 * System prompts depend only on settings, so they stay byte-identical across runs
 * and can be served from the prompt cache. Everything that changes goes in the user turn.
 */
import { z } from "zod";
import type { StoredRow } from "./messages.js";
import { localParts } from "./time.js";

const UNNAMED_GROUP = "(unnamed group)";

function localStamp(epochSeconds: number, tz: string): string {
  const { date, minutes } = localParts(epochSeconds, tz);
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return `${date} ${hh}:${mm}`;
}

function formatLine(m: StoredRow, tz: string): string {
  const sender = m.fromMe ? "Me (the parent)" : (m.senderName ?? "Unknown");
  const reply = m.quotedId ? " (reply)" : "";
  const media = m.kind === "text" ? "" : `[${m.kind}]`;
  const body = [media, m.text].filter(Boolean).join(" ");
  const edited = m.editedAt === null ? "" : " (edited)";
  return `[${localStamp(m.timestamp, tz)}] ${sender}${reply}: ${body}${edited}`;
}

/** Messages grouped by group in order of first appearance; deleted messages are left out. */
export function formatMessages(
  messages: StoredRow[],
  groupNames: Map<string, string>,
  tz: string,
): string {
  const byGroup = new Map<string, string[]>();
  for (const m of messages) {
    if (m.deleted) continue;
    const lines = byGroup.get(m.groupJid) ?? [];
    lines.push(formatLine(m, tz));
    byGroup.set(m.groupJid, lines);
  }
  return [...byGroup.entries()]
    .map(([jid, lines]) =>
      [`## Group: ${groupNames.get(jid) ?? UNNAMED_GROUP}`, ...lines].join("\n"),
    )
    .join("\n\n");
}

export interface Prompt {
  system: string;
  user: string;
}

const URGENT_DEFINITION = `An item is "urgent" when the parent must act within about 48 hours, or when a schedule changes for today or tomorrow, or when it concerns a child's safety or health. Examples: register before a deadline, sign and send a permission slip, pay a fee due soon, bring something tomorrow, a class or activity cancelled or moved for tomorrow. Everything else that asks the parent to do something is "normal".`;

export function triagePrompt(input: {
  language: string;
  timezone: string;
  now: number;
  newMessages: StoredRow[];
  context: StoredRow[];
  groupNames: Map<string, string>;
  alreadyAlerted: string[];
}): Prompt {
  const system = [
    "You help a busy parent who is in many WhatsApp groups (school, kindergarten, clubs). Messages are often in Hebrew.",
    "Find action items for this parent in the NEW messages. Use earlier messages only as context.",
    URGENT_DEFINITION,
    "Do not report an item that is already in the list of earlier alerts unless the new messages change its deadline or what must be done.",
    "Ignore greetings, thanks, jokes, and questions other parents ask each other unless they create a task for this parent.",
    "Use the exact group name. Deadlines as YYYY-MM-DD when a date is known or can be inferred from the current date, otherwise null.",
    `Write title and action in this language: ${input.language}. Keep them short and concrete.`,
    "Return an empty list when there is nothing to do.",
  ].join("\n\n");
  const context = formatMessages(input.context, input.groupNames, input.timezone) || "(none)";
  const alerts = input.alreadyAlerted.length
    ? input.alreadyAlerted.map((a) => `- ${a}`).join("\n")
    : "(none)";
  const user = [
    `Current local time: ${localStamp(input.now, input.timezone)} (${input.timezone})`,
    `# Earlier alerts\n${alerts}`,
    `# Earlier messages (context only)\n${context}`,
    `# NEW messages\n${formatMessages(input.newMessages, input.groupNames, input.timezone)}`,
  ].join("\n\n");
  return { system, user };
}

export function digestPrompt(input: {
  language: string;
  timezone: string;
  now: number;
  since: number;
  mode: "digest" | "followup";
  messages: StoredRow[];
  groupNames: Map<string, string>;
}): Prompt {
  const task =
    input.mode === "digest"
      ? "Write the parent's evening digest of these messages. First list every action item (anything the parent must do, prepare, pay, sign, bring or decide), with deadlines. Then, for each group that had messages, a short summary (one to three sentences) and up to three highlights worth knowing. Skip groups with only chatter."
      : "These messages arrived after the evening digest. List only action items and urgent news for the parent. Set nothing_important to true when there are none; then leave the lists empty.";
  const system = [
    "You help a busy parent who is in many WhatsApp groups (school, kindergarten, clubs). Messages are often in Hebrew.",
    task,
    URGENT_DEFINITION,
    "Use the exact group names. Deadlines as YYYY-MM-DD when a date is known or can be inferred, otherwise null.",
    "For each highlight you may add a short quote in the original language when the exact wording matters (times, places, items to bring); otherwise quote is null.",
    `Write everything except quotes in this language: ${input.language}. Be brief and concrete.`,
  ].join("\n\n");
  const user = [
    `Messages from ${localStamp(input.since, input.timezone)} to ${localStamp(input.now, input.timezone)} (${input.timezone})`,
    formatMessages(input.messages, input.groupNames, input.timezone),
  ].join("\n\n");
  return { system, user };
}

const actionItem = {
  group: z.string(),
  title: z.string(),
  action: z.string(),
  deadline: z.string().nullable(),
  urgency: z.enum(["urgent", "normal"]),
};

export const triageResultSchema = z.object({
  items: z.array(z.object({ ...actionItem, source_message_ids: z.array(z.string()) })),
});
export type TriageResult = z.infer<typeof triageResultSchema>;

export const digestResultSchema = z.object({
  action_items: z.array(z.object(actionItem)),
  groups: z.array(
    z.object({
      group: z.string(),
      summary: z.string(),
      highlights: z.array(z.object({ text: z.string(), quote: z.string().nullable() })),
    }),
  ),
  nothing_important: z.boolean(),
});
export type DigestResult = z.infer<typeof digestResultSchema>;

function normalizeKey(text: string): string {
  return text
    .normalize("NFC")
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Stable identity of an action item, used to email each urgent item once. */
export function itemFingerprint(item: {
  group: string;
  title: string;
  deadline: string | null;
}): string {
  return [normalizeKey(item.group), normalizeKey(item.title), item.deadline ?? ""].join("|");
}
