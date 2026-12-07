import { describe, expect, it } from "vitest";
import type { DigestResult } from "./prompts.js";
import {
  TELEGRAM_LIMIT,
  findStartChat,
  splitBlocks,
  telegramConnected,
  telegramDigest,
  telegramNotice,
  telegramUrgent,
  type TelegramUpdate,
} from "./telegram.js";

const item = {
  group: "Class 3B",
  title: "Подписать разрешение",
  action: "Подписать и отправить учителю",
  deadline: "2026-12-07",
};

const footer = {
  from: "2026-12-05 21:00",
  to: "2026-12-06 21:00",
  messages: 42,
  spentTodayUsd: 0.0312,
};

const result: DigestResult = {
  action_items: [{ ...item, urgency: "urgent" }],
  groups: [
    {
      group: "Class 3B",
      summary: "Экскурсия в зоопарк в четверг.",
      highlights: [{ text: "Взять обед", quote: "להביא ארוחת צהריים" }],
    },
  ],
  nothing_important: false,
};

const digest = (overrides: Partial<Parameters<typeof telegramDigest>[0]> = {}) =>
  telegramDigest({
    result,
    mode: "digest",
    language: "ru",
    date: "2026-12-06",
    footer,
    warnings: [],
    ...overrides,
  });

describe("telegramUrgent", () => {
  it("starts with an urgent header with date and groups, then items and the footer", () => {
    const msg = telegramUrgent({
      items: [item, { ...item, group: "Football", title: "Форма", deadline: null }],
      language: "ru",
      date: "2026-12-06",
      footer,
    });
    expect(msg.kind).toBe("urgent");
    expect(msg.parts).toHaveLength(1);
    const text = msg.parts[0] ?? "";
    expect(text.startsWith("🚨 <b>Срочно</b> · 2026-12-06 · Class 3B, Football")).toBe(true);
    expect(text).toContain("<b>Подписать разрешение</b>");
    expect(text).toContain("Срок: 2026-12-07");
    expect(text).toContain("<i>Период: 2026-12-05 21:00 — 2026-12-06 21:00.");
    expect(text.indexOf("Подписать разрешение")).toBeLessThan(text.indexOf("Период"));
  });

  it("escapes model output so it cannot inject formatting", () => {
    const msg = telegramUrgent({
      items: [{ ...item, title: "<b>x</b> & <a href='y'>" }],
      language: "en",
      date: "2026-12-06",
      footer,
    });
    expect(msg.parts[0]).toContain("&lt;b&gt;x&lt;/b&gt; &amp; &lt;a href='y'&gt;");
  });
});

describe("telegramDigest", () => {
  it("shows action items first, then each group with highlights and original quotes", () => {
    const msg = digest();
    expect(msg.kind).toBe("digest");
    const text = msg.parts.join("\n");
    expect(text.startsWith("📋 <b>Сводка</b> · 2026-12-06")).toBe(true);
    expect(text.indexOf("Что нужно сделать")).toBeLessThan(text.indexOf("Экскурсия"));
    expect(text).toContain("<b>Class 3B</b>");
    expect(text).toContain("<blockquote>להביא ארוחת צהריים</blockquote>");
  });

  it("uses the follow-up header", () => {
    const msg = digest({ mode: "followup", language: "en" });
    expect(msg.kind).toBe("followup");
    expect(msg.parts[0]?.startsWith("🌙 <b>Follow-up</b> · 2026-12-06")).toBe(true);
  });

  it("renders a short 'nothing new' digest", () => {
    const msg = digest({ result: null });
    expect(msg.parts).toHaveLength(1);
    expect(msg.parts[0]).toContain("Новых сообщений нет.");
  });

  it("shows warnings before the content", () => {
    const text = digest({ warnings: ["WhatsApp was disconnected for 5 hours."] }).parts.join("\n");
    expect(text).toContain("WhatsApp was disconnected for 5 hours.");
    expect(text.indexOf("disconnected")).toBeLessThan(text.indexOf("Что нужно сделать"));
  });

  it("uses Hebrew labels and falls back to English for other languages", () => {
    expect(digest({ language: "he" }).parts[0]).toContain("<b>סיכום</b>");
    expect(digest({ language: "de" }).parts[0]).toContain("<b>Digest</b>");
  });

  it("splits a long digest into messages within Telegram's limit, between groups", () => {
    const many: DigestResult = {
      ...result,
      groups: Array.from({ length: 40 }, (_, i) => ({
        group: `Group ${i}`,
        summary: "Длинное описание. ".repeat(12),
        highlights: [{ text: "Пункт", quote: null }],
      })),
    };
    const msg = digest({ result: many });
    expect(msg.parts.length).toBeGreaterThan(1);
    for (const part of msg.parts) {
      expect(part.length).toBeLessThanOrEqual(TELEGRAM_LIMIT);
      expect(part.split("<b>").length).toBe(part.split("</b>").length);
    }
    const all = msg.parts.join("\n");
    for (let i = 0; i < 40; i++) expect(all).toContain(`<b>Group ${i}</b>`);
  });
});

describe("telegramNotice and telegramConnected", () => {
  it.each(["relink", "budget"] as const)("renders the %s notice", (kind) => {
    const msg = telegramNotice({ kind, language: "ru", date: "2026-12-06" });
    expect(msg.kind).toBe("notice");
    expect(msg.parts[0]).toMatch(/^⚠️ <b>.+<\/b> · 2026-12-06\n\n.{20,}/s);
  });

  it("confirms the linked chat in the configured language", () => {
    const msg = telegramConnected("ru");
    expect(msg.kind).toBe("connected");
    expect(msg.parts[0]).toContain("Подключено");
  });
});

describe("splitBlocks", () => {
  it("joins blocks with a blank line while they fit", () => {
    expect(splitBlocks(["a", "b", "c"], 10)).toEqual(["a\n\nb\n\nc"]);
    expect(splitBlocks(["aaaa", "bbbb", "cc"], 10)).toEqual(["aaaa\n\nbbbb", "cc"]);
  });

  it("cuts a block that alone is too long as plain text, without breaking entities", () => {
    const block = `<b>${"x".repeat(7)}&amp;${"y".repeat(10)}</b>`;
    const parts = splitBlocks([block], 10);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(10);
      expect(p).not.toMatch(/<\/?b>/);
    }
    expect(parts.join("")).toBe(`${"x".repeat(7)}&amp;${"y".repeat(10)}`);
    expect(parts.some((p) => p.includes("&amp;"))).toBe(true);
  });

  it("returns nothing for no blocks", () => {
    expect(splitBlocks([], 10)).toEqual([]);
  });
});

describe("findStartChat", () => {
  const update = (id: number, text: string, type = "private", chat = 555): TelegramUpdate => ({
    update_id: id,
    message: { text, chat: { id: chat, type } },
  });

  it("finds the private chat that sent /start with the code", () => {
    expect(findStartChat([update(1, "hi"), update(2, "/start CODE1")], "CODE1")).toEqual({
      chatId: 555,
      nextOffset: 3,
    });
  });

  it("ignores wrong codes, plain /start, groups and updates without text", () => {
    const updates: TelegramUpdate[] = [
      update(10, "/start"),
      update(11, "/start OTHER"),
      update(12, "/start CODE1", "group", 777),
      { update_id: 13 },
    ];
    expect(findStartChat(updates, "CODE1")).toEqual({ chatId: null, nextOffset: 14 });
  });

  it("has no next offset when there are no updates", () => {
    expect(findStartChat([], "CODE1")).toEqual({ chatId: null, nextOffset: null });
  });
});
