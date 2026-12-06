/**
 * Normalization of incoming WhatsApp messages (SPEC §4.1). Pure, no I/O.
 *
 * `IncomingMessage` is a structural subset of Baileys' `WAMessage`, so core
 * code never imports Baileys (CLAUDE.md guardrail 1).
 */

export type MessageKind =
  | "text"
  | "image"
  | "video"
  | "document"
  | "audio"
  | "sticker"
  | "poll"
  | "location"
  | "contact"
  | "other";

interface ContextInfo {
  stanzaId?: string | null;
}

interface PollOption {
  optionName?: string | null;
}

interface Poll {
  name?: string | null;
  options?: PollOption[] | null;
}

export interface MessageContent {
  conversation?: string | null;
  extendedTextMessage?: { text?: string | null; contextInfo?: ContextInfo | null } | null;
  imageMessage?: { caption?: string | null; contextInfo?: ContextInfo | null } | null;
  videoMessage?: { caption?: string | null; contextInfo?: ContextInfo | null } | null;
  documentMessage?: {
    caption?: string | null;
    fileName?: string | null;
    contextInfo?: ContextInfo | null;
  } | null;
  audioMessage?: { contextInfo?: ContextInfo | null } | null;
  stickerMessage?: { contextInfo?: ContextInfo | null } | null;
  pollCreationMessage?: Poll | null;
  pollCreationMessageV2?: Poll | null;
  pollCreationMessageV3?: Poll | null;
  locationMessage?: { name?: string | null; address?: string | null } | null;
  contactMessage?: { displayName?: string | null } | null;
  reactionMessage?: unknown;
  protocolMessage?: {
    type?: number | null;
    key?: { id?: string | null } | null;
    editedMessage?: MessageContent | null;
  } | null;
  ephemeralMessage?: { message?: MessageContent | null } | null;
  viewOnceMessage?: { message?: MessageContent | null } | null;
  viewOnceMessageV2?: { message?: MessageContent | null } | null;
  documentWithCaptionMessage?: { message?: MessageContent | null } | null;
}

export interface IncomingMessage {
  key: {
    remoteJid?: string | null;
    id?: string | null;
    fromMe?: boolean | null;
    participant?: string | null;
  };
  message?: MessageContent | null;
  messageTimestamp?: number | { toNumber(): number } | null;
  pushName?: string | null;
}

export interface StoredMessage {
  groupJid: string;
  id: string;
  senderJid: string;
  senderName: string | null;
  fromMe: boolean;
  /** Seconds since epoch. */
  timestamp: number;
  kind: MessageKind;
  text: string;
  quotedId: string | null;
}

/** A stored message with its later edits and deletion applied. */
export interface StoredRow extends StoredMessage {
  editedAt: number | null;
  deleted: boolean;
}

export type NormalizedEvent =
  | { type: "message"; message: StoredMessage }
  | { type: "edit"; groupJid: string; id: string; text: string; timestamp: number }
  | { type: "delete"; groupJid: string; id: string }
  | { type: "ignore"; reason: string };

/** WhatsApp protocol message types used here (proto.Message.ProtocolMessage.Type). */
const PROTOCOL_REVOKE = 0;
const PROTOCOL_MESSAGE_EDIT = 14;

const GROUP_SUFFIX = "@g.us";

function unwrap(content: MessageContent): MessageContent {
  const inner =
    content.ephemeralMessage?.message ??
    content.viewOnceMessage?.message ??
    content.viewOnceMessageV2?.message ??
    content.documentWithCaptionMessage?.message;
  return inner ? unwrap(inner) : content;
}

function pollText(poll: Poll): string {
  const options = (poll.options ?? [])
    .map((o) => o.optionName)
    .filter((o): o is string => Boolean(o))
    .map((o) => `- ${o}`);
  return [poll.name ?? "", ...options].filter(Boolean).join("\n");
}

function joinParts(parts: (string | null | undefined)[], separator: string): string {
  return parts.filter((p): p is string => Boolean(p)).join(separator);
}

interface Extracted {
  kind: MessageKind;
  text: string;
  quotedId: string | null;
}

function extract(c: MessageContent): Extracted {
  const quoted = (info: ContextInfo | null | undefined) => info?.stanzaId ?? null;
  if (c.conversation != null) return { kind: "text", text: c.conversation, quotedId: null };
  if (c.extendedTextMessage) {
    const m = c.extendedTextMessage;
    return { kind: "text", text: m.text ?? "", quotedId: quoted(m.contextInfo) };
  }
  if (c.imageMessage) {
    const m = c.imageMessage;
    return { kind: "image", text: m.caption ?? "", quotedId: quoted(m.contextInfo) };
  }
  if (c.videoMessage) {
    const m = c.videoMessage;
    return { kind: "video", text: m.caption ?? "", quotedId: quoted(m.contextInfo) };
  }
  if (c.documentMessage) {
    const m = c.documentMessage;
    return {
      kind: "document",
      text: joinParts([m.caption, m.fileName], "\n"),
      quotedId: quoted(m.contextInfo),
    };
  }
  if (c.audioMessage)
    return { kind: "audio", text: "", quotedId: quoted(c.audioMessage.contextInfo) };
  if (c.stickerMessage) {
    return { kind: "sticker", text: "", quotedId: quoted(c.stickerMessage.contextInfo) };
  }
  const poll = c.pollCreationMessage ?? c.pollCreationMessageV2 ?? c.pollCreationMessageV3;
  if (poll) return { kind: "poll", text: pollText(poll), quotedId: null };
  if (c.locationMessage) {
    const m = c.locationMessage;
    return { kind: "location", text: joinParts([m.name, m.address], ", "), quotedId: null };
  }
  if (c.contactMessage) {
    return { kind: "contact", text: c.contactMessage.displayName ?? "", quotedId: null };
  }
  return { kind: "other", text: "", quotedId: null };
}

function toSeconds(ts: IncomingMessage["messageTimestamp"]): number {
  if (ts == null) return 0;
  return typeof ts === "number" ? ts : ts.toNumber();
}

export function normalizeMessage(incoming: IncomingMessage): NormalizedEvent {
  const groupJid = incoming.key.remoteJid;
  const id = incoming.key.id;
  if (!groupJid || !id) return { type: "ignore", reason: "missing key" };
  if (!groupJid.endsWith(GROUP_SUFFIX)) return { type: "ignore", reason: "not a group" };
  if (!incoming.message) return { type: "ignore", reason: "no content" };

  const content = unwrap(incoming.message);
  const timestamp = toSeconds(incoming.messageTimestamp);

  if (content.reactionMessage) return { type: "ignore", reason: "reaction" };

  if (content.protocolMessage) {
    const p = content.protocolMessage;
    const targetId = p.key?.id;
    if (!targetId) return { type: "ignore", reason: "protocol message without target" };
    if (p.type === PROTOCOL_REVOKE) return { type: "delete", groupJid, id: targetId };
    if (p.type === PROTOCOL_MESSAGE_EDIT && p.editedMessage) {
      const { text } = extract(unwrap(p.editedMessage));
      return { type: "edit", groupJid, id: targetId, text, timestamp };
    }
    return { type: "ignore", reason: "protocol message" };
  }

  const { kind, text, quotedId } = extract(content);
  return {
    type: "message",
    message: {
      groupJid,
      id,
      senderJid: incoming.key.participant ?? "",
      senderName: incoming.pushName ?? null,
      fromMe: incoming.key.fromMe ?? false,
      timestamp,
      kind,
      text,
      quotedId,
    },
  };
}

/** History sent when the device is first linked is kept only for this long (SPEC §4.1). */
export const HISTORY_WINDOW_SECONDS = 24 * 3600;

export function isWithinHistoryWindow(timestamp: number, nowSeconds: number): boolean {
  return nowSeconds - timestamp <= HISTORY_WINDOW_SECONDS;
}
