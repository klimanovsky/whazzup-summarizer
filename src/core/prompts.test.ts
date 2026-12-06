import { describe, expect, it } from "vitest";
import type { StoredRow } from "./messages.js";
import {
  digestPrompt,
  digestResultSchema,
  formatMessages,
  itemFingerprint,
  triagePrompt,
  triageResultSchema,
} from "./prompts.js";
import { zonedToEpoch } from "./time.js";

const TZ = "Asia/Jerusalem";
const t = (time: string) => zonedToEpoch("2026-12-06", time, TZ);

function row(id: string, extra: Partial<StoredRow> = {}): StoredRow {
  return {
    groupJid: "1@g.us",
    id,
    senderJid: "a@lid",
    senderName: "Dana",
    fromMe: false,
    timestamp: t("08:15"),
    kind: "text",
    text: `Message ${id}`,
    quotedId: null,
    editedAt: null,
    deleted: false,
    ...extra,
  };
}

const names = new Map([
  ["1@g.us", "Class 3B"],
  ["2@g.us", "Football"],
]);

describe("formatMessages", () => {
  it("groups messages under group names with local time and sender", () => {
    const text = formatMessages(
      [row("A"), row("B", { groupJid: "2@g.us", timestamp: t("09:00") }), row("C")],
      names,
      TZ,
    );
    expect(text).toBe(
      [
        "## Group: Class 3B",
        "[2026-12-06 08:15] Dana: Message A",
        "[2026-12-06 08:15] Dana: Message C",
        "",
        "## Group: Football",
        "[2026-12-06 09:00] Dana: Message B",
      ].join("\n"),
    );
  });

  it("marks media, replies, edits and the parent's own messages; skips deleted ones", () => {
    const text = formatMessages(
      [
        row("A", { kind: "image", text: "Form attached" }),
        row("B", { kind: "audio", text: "" }),
        row("C", { quotedId: "A" }),
        row("D", { editedAt: t("08:20") }),
        row("E", { fromMe: true }),
        row("F", { deleted: true, text: "" }),
        row("G", { senderName: null }),
        row("H", { groupJid: "9@g.us" }),
      ],
      names,
      TZ,
    );
    expect(text).toContain("Dana: [image] Form attached");
    expect(text).toContain("Dana: [audio]");
    expect(text).toContain("Dana (reply): Message C");
    expect(text).toContain("Dana: Message D (edited)");
    expect(text).toContain("Me (the parent): Message E");
    expect(text).not.toContain("Message F");
    expect(text).toContain("Unknown: Message G");
    expect(text).toContain("## Group: (unnamed group)");
  });
});

describe("triagePrompt", () => {
  it("separates new messages from context, lists earlier alerts and states language and time", () => {
    const p = triagePrompt({
      language: "ru",
      timezone: TZ,
      now: t("10:00"),
      newMessages: [row("NEW")],
      context: [row("OLD", { timestamp: t("07:00") })],
      groupNames: names,
      alreadyAlerted: ["Permission slip for the zoo trip"],
    });
    expect(p.system).toContain("ru");
    expect(p.user).toContain("Current local time: 2026-12-06 10:00 (Asia/Jerusalem)");
    expect(p.user.indexOf("Message OLD")).toBeLessThan(p.user.indexOf("Message NEW"));
    expect(p.user).toContain("Permission slip for the zoo trip");
  });

  it("keeps the system prompt identical across runs (prompt caching)", () => {
    const base = {
      language: "ru",
      timezone: TZ,
      groupNames: names,
      context: [],
      alreadyAlerted: [],
    };
    const a = triagePrompt({ ...base, now: t("10:00"), newMessages: [row("A")] });
    const b = triagePrompt({ ...base, now: t("11:00"), newMessages: [row("B")] });
    expect(a.system).toBe(b.system);
  });

  it("says when there is no context or no earlier alerts", () => {
    const p = triagePrompt({
      language: "en",
      timezone: TZ,
      now: t("10:00"),
      newMessages: [row("A")],
      context: [],
      groupNames: names,
      alreadyAlerted: [],
    });
    expect(p.user).toContain("(none)");
  });
});

describe("digestPrompt", () => {
  it("differs between digest and follow-up and includes the period", () => {
    const common = {
      language: "ru",
      timezone: TZ,
      now: t("21:00"),
      since: t("00:00") - 3 * 3600,
      messages: [row("A")],
      groupNames: names,
    };
    const digest = digestPrompt({ ...common, mode: "digest" });
    const followup = digestPrompt({ ...common, mode: "followup" });
    expect(digest.system).not.toBe(followup.system);
    expect(digest.user).toContain("Messages from 2026-12-05 21:00 to 2026-12-06 21:00");
    expect(digest.user).toContain("Message A");
  });
});

describe("result schemas", () => {
  it("accept well-formed model output", () => {
    expect(
      triageResultSchema.parse({
        items: [
          {
            group: "Class 3B",
            title: "Sign the zoo permission",
            action: "Sign and send the form to the teacher",
            deadline: "2026-12-07",
            urgency: "urgent",
            source_message_ids: ["A"],
          },
        ],
      }).items,
    ).toHaveLength(1);
    expect(
      digestResultSchema.parse({
        action_items: [],
        groups: [{ group: "Football", summary: "Training moved", highlights: [] }],
        nothing_important: false,
      }).groups,
    ).toHaveLength(1);
  });
});

describe("itemFingerprint", () => {
  it("ignores case, spacing and punctuation differences", () => {
    const a = itemFingerprint({
      group: "Class 3B",
      title: "Sign the zoo permission!",
      deadline: "2026-12-07",
    });
    const b = itemFingerprint({
      group: "class 3b",
      title: "  sign the  ZOO permission ",
      deadline: "2026-12-07",
    });
    expect(a).toBe(b);
  });

  it("differs for different deadlines or groups", () => {
    const base = { group: "Class 3B", title: "Pay for trip", deadline: "2026-12-07" };
    expect(itemFingerprint(base)).not.toBe(itemFingerprint({ ...base, deadline: "2026-12-08" }));
    expect(itemFingerprint(base)).not.toBe(itemFingerprint({ ...base, group: "Football" }));
    expect(itemFingerprint({ ...base, deadline: null })).toContain("pay for trip");
  });
});
