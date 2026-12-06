import { describe, expect, it } from "vitest";
import {
  isWithinHistoryWindow,
  normalizeMessage,
  type IncomingMessage,
  type MessageContent,
} from "./messages.js";

const GROUP = "120363000000000001@g.us";
const ALICE = "972500000001@s.whatsapp.net";

function incoming(message: MessageContent | null, extra: Partial<IncomingMessage> = {}) {
  return {
    key: { remoteJid: GROUP, id: "MSG1", fromMe: false, participant: ALICE },
    message,
    messageTimestamp: 1_765_000_000,
    pushName: "Alice",
    ...extra,
  } satisfies IncomingMessage;
}

describe("normalizeMessage", () => {
  it("normalizes a plain text group message", () => {
    expect(normalizeMessage(incoming({ conversation: "Trip on Thursday" }))).toEqual({
      type: "message",
      message: {
        groupJid: GROUP,
        id: "MSG1",
        senderJid: ALICE,
        senderName: "Alice",
        fromMe: false,
        timestamp: 1_765_000_000,
        kind: "text",
        text: "Trip on Thursday",
        quotedId: null,
      },
    });
  });

  it("reads extended text and the quoted message id", () => {
    const result = normalizeMessage(
      incoming({
        extendedTextMessage: { text: "Yes, 8:00", contextInfo: { stanzaId: "MSG0" } },
      }),
    );
    expect(result).toMatchObject({
      type: "message",
      message: { kind: "text", text: "Yes, 8:00", quotedId: "MSG0" },
    });
  });

  it("accepts Long-like timestamps", () => {
    const result = normalizeMessage(
      incoming({ conversation: "hi" }, { messageTimestamp: { toNumber: () => 1_700_000_000 } }),
    );
    expect(result).toMatchObject({ message: { timestamp: 1_700_000_000 } });
  });

  it.each([
    [
      "image with caption",
      { imageMessage: { caption: "Permission form", contextInfo: { stanzaId: "Q1" } } },
      "image",
      "Permission form",
      "Q1",
    ],
    ["image without caption", { imageMessage: {} }, "image", "", null],
    ["video", { videoMessage: { caption: "Rehearsal" } }, "video", "Rehearsal", null],
    [
      "document",
      { documentMessage: { fileName: "form.pdf", caption: "Sign please" } },
      "document",
      "Sign please\nform.pdf",
      null,
    ],
    [
      "document without caption",
      { documentMessage: { fileName: "menu.pdf" } },
      "document",
      "menu.pdf",
      null,
    ],
    ["audio", { audioMessage: {} }, "audio", "", null],
    ["sticker", { stickerMessage: {} }, "sticker", "", null],
    [
      "poll",
      {
        pollCreationMessage: {
          name: "Who can drive?",
          options: [{ optionName: "Me" }, { optionName: "Not me" }],
        },
      },
      "poll",
      "Who can drive?\n- Me\n- Not me",
      null,
    ],
    [
      "poll v3",
      { pollCreationMessageV3: { name: "Date?", options: [{ optionName: "Sun" }] } },
      "poll",
      "Date?\n- Sun",
      null,
    ],
    [
      "location",
      { locationMessage: { name: "Park", address: "Herzl 1" } },
      "location",
      "Park, Herzl 1",
      null,
    ],
    [
      "contact",
      { contactMessage: { displayName: "Teacher Dana" } },
      "contact",
      "Teacher Dana",
      null,
    ],
    ["unknown content", { somethingNew: {} }, "other", "", null],
  ])("handles %s", (_name, message, kind, text, quotedId) => {
    const result = normalizeMessage(incoming(message as MessageContent));
    expect(result).toMatchObject({ type: "message", message: { kind, text, quotedId } });
  });

  it.each([
    ["ephemeral", { ephemeralMessage: { message: { conversation: "secret" } } }],
    ["view once", { viewOnceMessageV2: { message: { imageMessage: { caption: "secret" } } } }],
    [
      "document with caption",
      { documentWithCaptionMessage: { message: { documentMessage: { caption: "secret" } } } },
    ],
  ])("unwraps %s messages", (_name, message) => {
    const result = normalizeMessage(incoming(message as MessageContent));
    expect(result).toMatchObject({ type: "message", message: { text: "secret" } });
  });

  it("turns a protocol edit into an edit event", () => {
    const result = normalizeMessage(
      incoming(
        {
          protocolMessage: {
            type: 14,
            key: { id: "MSG0" },
            editedMessage: { conversation: "Trip moved to Friday" },
          },
        },
        { key: { remoteJid: GROUP, id: "EDIT1", fromMe: false, participant: ALICE } },
      ),
    );
    expect(result).toEqual({
      type: "edit",
      groupJid: GROUP,
      id: "MSG0",
      text: "Trip moved to Friday",
      timestamp: 1_765_000_000,
    });
  });

  it("turns a protocol revoke into a delete event", () => {
    const result = normalizeMessage(
      incoming({ protocolMessage: { type: 0, key: { id: "MSG0" } } }),
    );
    expect(result).toEqual({ type: "delete", groupJid: GROUP, id: "MSG0" });
  });

  it.each([
    ["private chat", incoming({ conversation: "hi" }, { key: { remoteJid: ALICE, id: "X" } })],
    [
      "status broadcast",
      incoming({ conversation: "hi" }, { key: { remoteJid: "status@broadcast", id: "X" } }),
    ],
    ["missing chat id", incoming({ conversation: "hi" }, { key: { id: "X" } })],
    ["missing message id", incoming({ conversation: "hi" }, { key: { remoteJid: GROUP } })],
    ["empty content", incoming(null)],
    ["reaction", incoming({ reactionMessage: { text: "👍", key: { id: "MSG0" } } })],
    ["other protocol message", incoming({ protocolMessage: { type: 3 } })],
    ["edit without target", incoming({ protocolMessage: { type: 14 } })],
  ])("ignores %s", (_name, message) => {
    expect(normalizeMessage(message).type).toBe("ignore");
  });

  it("marks the owner's own messages and falls back to the chat for the sender", () => {
    const result = normalizeMessage(
      incoming(
        { conversation: "I can drive" },
        { key: { remoteJid: GROUP, id: "MINE", fromMe: true }, pushName: null },
      ),
    );
    expect(result).toMatchObject({
      type: "message",
      message: { fromMe: true, senderJid: "", senderName: null },
    });
  });

  it("treats a missing timestamp as 0", () => {
    const result = normalizeMessage(incoming({ conversation: "hi" }, { messageTimestamp: null }));
    expect(result).toMatchObject({ message: { timestamp: 0 } });
  });
});

describe("isWithinHistoryWindow", () => {
  const now = 1_765_000_000;
  it("keeps history messages from the last 24 hours", () => {
    expect(isWithinHistoryWindow(now - 23 * 3600, now)).toBe(true);
    expect(isWithinHistoryWindow(now - 24 * 3600, now)).toBe(true);
  });
  it("drops older history messages", () => {
    expect(isWithinHistoryWindow(now - 24 * 3600 - 1, now)).toBe(false);
  });
});
