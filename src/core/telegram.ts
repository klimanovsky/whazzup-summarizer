/**
 * Telegram message rendering and chat linking (SPEC §4.6). Pure.
 * Output uses Telegram's HTML subset; all model output is escaped.
 */
import { esc, labelsFor, type ActionItem, type Footer, type Labels } from "./labels.js";
import type { DigestResult } from "./prompts.js";

/** Telegram's maximum message length. */
export const TELEGRAM_LIMIT = 4096;

export type MessageKind = "urgent" | "digest" | "followup" | "notice" | "connected";

/** One logical message; each part is sent as a separate Telegram message. */
export interface OutgoingMessage {
  kind: MessageKind;
  parts: string[];
}

/** The fields of a Telegram `Update` this module reads. */
export interface TelegramUpdate {
  update_id: number;
  message?: { text?: string; chat: { id: number; type: string } };
}

const SEPARATOR = "\n\n";

/**
 * Joins self-contained blocks into messages of at most `limit` characters, never splitting a
 * block that fits. A block too long on its own loses its formatting and is cut as plain text.
 */
export function splitBlocks(blocks: string[], limit = TELEGRAM_LIMIT): string[] {
  const pieces = blocks.flatMap((b) => (b.length <= limit ? [b] : cutPlain(b, limit)));
  const parts: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (!current) current = piece;
    else if (current.length + SEPARATOR.length + piece.length <= limit) {
      current += SEPARATOR + piece;
    } else {
      parts.push(current);
      current = piece;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function cutPlain(block: string, limit: number): string[] {
  const plain = block.replace(/<[^>]*>/g, "");
  const out: string[] = [];
  let rest = plain;
  while (rest.length > limit) {
    let cut = limit;
    // Do not cut inside an escaped entity such as &amp;
    const amp = rest.lastIndexOf("&", cut - 1);
    if (amp > 0 && amp > cut - 6 && !rest.slice(amp, cut).includes(";")) cut = amp;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) out.push(rest);
  return out;
}

function header(emoji: string, title: string, date: string, extra?: string): string {
  return `${emoji} <b>${esc(title)}</b> · ${esc(date)}${extra ? ` · ${esc(extra)}` : ""}`;
}

function itemBlock(i: ActionItem, l: Labels): string {
  const lines = [`• <b>${esc(i.title)}</b> · ${esc(i.group)}`, esc(i.action)];
  if (i.deadline) lines.push(`${esc(l.deadline)}: ${esc(i.deadline)}`);
  return lines.join("\n");
}

function footerBlock(l: Labels, f: Footer): string {
  return `<i>${esc(l.footer(f))}</i>`;
}

function withHeading(heading: string, blocks: string[]): string[] {
  const [first, ...rest] = blocks;
  return first === undefined ? [] : [`<b>${esc(heading)}</b>\n${first}`, ...rest];
}

export function telegramUrgent(input: {
  items: ActionItem[];
  language: string;
  date: string;
  footer: Footer;
}): OutgoingMessage {
  const { labels: l } = labelsFor(input.language);
  const groups = [...new Set(input.items.map((i) => i.group))].join(", ");
  return {
    kind: "urgent",
    parts: splitBlocks([
      header("🚨", l.urgent, input.date, groups),
      ...input.items.map((i) => itemBlock(i, l)),
      footerBlock(l, input.footer),
    ]),
  };
}

export function telegramDigest(input: {
  result: DigestResult | null;
  mode: "digest" | "followup";
  language: string;
  date: string;
  footer: Footer;
  warnings: string[];
}): OutgoingMessage {
  const { labels: l } = labelsFor(input.language);
  const blocks =
    input.mode === "digest"
      ? [header("📋", l.digestTitle, input.date)]
      : [header("🌙", l.followupTitle, input.date)];
  if (input.warnings.length) {
    blocks.push([`⚠️ <b>${esc(l.warnings)}:</b>`, ...input.warnings.map(esc)].join("\n"));
  }
  const r = input.result;
  if (!r) blocks.push(esc(l.nothingNew));
  else {
    blocks.push(
      ...withHeading(
        l.actionItems,
        r.action_items.map((i) => itemBlock(i, l)),
      ),
    );
    blocks.push(
      ...withHeading(
        l.groups,
        r.groups.map((g) =>
          [
            `👥 <b>${esc(g.group)}</b>`,
            esc(g.summary),
            ...g.highlights.map(
              (h) =>
                `• ${esc(h.text)}${h.quote ? `\n<blockquote>${esc(h.quote)}</blockquote>` : ""}`,
            ),
          ].join("\n"),
        ),
      ),
    );
  }
  blocks.push(footerBlock(l, input.footer));
  return { kind: input.mode, parts: splitBlocks(blocks) };
}

export function telegramNotice(input: {
  kind: "relink" | "budget";
  language: string;
  date: string;
}): OutgoingMessage {
  const { labels: l } = labelsFor(input.language);
  const title = input.kind === "relink" ? l.relinkTitle : l.budgetTitle;
  const body = input.kind === "relink" ? l.relinkBody : l.budgetBody;
  return { kind: "notice", parts: splitBlocks([header("⚠️", title, input.date), esc(body)]) };
}

export function telegramConnected(language: string): OutgoingMessage {
  return { kind: "connected", parts: [`✅ ${esc(labelsFor(language).labels.connected)}`] };
}

/**
 * Looks for `/start <code>` sent from a private chat. Everything else is ignored, so a stranger
 * who finds the bot cannot link their chat. `nextOffset` acknowledges the updates read.
 */
export function findStartChat(
  updates: TelegramUpdate[],
  code: string,
): { chatId: number | null; nextOffset: number | null } {
  let chatId: number | null = null;
  let maxId: number | null = null;
  for (const u of updates) {
    maxId = maxId === null ? u.update_id : Math.max(maxId, u.update_id);
    const m = u.message;
    if (chatId === null && m?.chat.type === "private" && m.text?.trim() === `/start ${code}`) {
      chatId = m.chat.id;
    }
  }
  return { chatId, nextOffset: maxId === null ? null : maxId + 1 };
}
