import { describe, expect, it } from "vitest";
import type { DigestResult } from "./prompts.js";
import { renderDigest, renderNotice, renderUrgent } from "./render.js";

const item = {
  group: "Class 3B",
  title: "Подписать разрешение",
  action: "Подписать и отправить учителю",
  deadline: "2026-12-07",
  urgency: "urgent" as const,
};

const footer = {
  from: "2026-12-05 21:00",
  to: "2026-12-06 21:00",
  messages: 42,
  spentTodayUsd: 0.0312,
};

describe("renderUrgent", () => {
  it("builds a subject with date and groups, and lists items in text and HTML", () => {
    const email = renderUrgent({
      items: [item, { ...item, group: "Football", title: "Форма", deadline: null }],
      language: "ru",
      date: "2026-12-06",
      footer,
    });
    expect(email.subject).toBe("[URGENT] 2026-12-06 · Class 3B, Football");
    expect(email.text).toContain("Подписать разрешение");
    expect(email.text).toContain("Срок: 2026-12-07");
    expect(email.html).toContain("<h2>Срочно</h2>");
    expect(email.text).toContain("42");
  });

  it("escapes HTML in model output", () => {
    const email = renderUrgent({
      items: [{ ...item, title: "<script>alert(1)</script>" }],
      language: "en",
      date: "2026-12-06",
      footer,
    });
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
  });
});

describe("renderDigest", () => {
  const result: DigestResult = {
    action_items: [item],
    groups: [
      {
        group: "Class 3B",
        summary: "Экскурсия в зоопарк в четверг.",
        highlights: [{ text: "Взять обед", quote: "להביא ארוחת צהריים" }],
      },
    ],
    nothing_important: false,
  };

  it("shows action items first, then each group with highlights and original quotes", () => {
    const email = renderDigest({
      result,
      mode: "digest",
      language: "ru",
      date: "2026-12-06",
      footer,
      warnings: [],
    });
    expect(email.subject).toBe("[Digest] 2026-12-06 · 1 action item(s)");
    expect(email.text.indexOf("Подписать разрешение")).toBeLessThan(
      email.text.indexOf("Экскурсия"),
    );
    expect(email.html).toContain('<blockquote dir="auto">להביא ארוחת צהריים</blockquote>');
  });

  it("uses the follow-up subject", () => {
    const email = renderDigest({
      result,
      mode: "followup",
      language: "en",
      date: "2026-12-06",
      footer,
      warnings: [],
    });
    expect(email.subject).toBe("[Follow-up] 2026-12-06 · 1 action item(s)");
    expect(email.html).toContain("Action items");
  });

  it("renders a short 'nothing new' digest", () => {
    const email = renderDigest({
      result: null,
      mode: "digest",
      language: "ru",
      date: "2026-12-06",
      footer,
      warnings: [],
    });
    expect(email.subject).toBe("[Digest] 2026-12-06 · nothing new");
    expect(email.text).toContain("Новых сообщений нет");
  });

  it("lays out Hebrew right to left and falls back to English labels for other languages", () => {
    const he = renderDigest({
      result,
      mode: "digest",
      language: "he",
      date: "2026-12-06",
      footer,
      warnings: [],
    });
    expect(he.html).toContain('dir="rtl"');
    const de = renderDigest({
      result,
      mode: "digest",
      language: "de",
      date: "2026-12-06",
      footer,
      warnings: [],
    });
    expect(de.html).toContain("Action items");
    expect(de.html).toContain('dir="ltr"');
  });

  it("shows warnings such as possibly missed messages", () => {
    const email = renderDigest({
      result,
      mode: "digest",
      language: "en",
      date: "2026-12-06",
      footer,
      warnings: ["WhatsApp was disconnected for 5 hours."],
    });
    expect(email.text).toContain("WhatsApp was disconnected for 5 hours.");
  });
});

describe("renderNotice", () => {
  it.each(["relink", "budget"] as const)("renders the %s notice", (kind) => {
    const email = renderNotice({ kind, language: "ru", date: "2026-12-06" });
    expect(email.subject).toMatch(/^\[Action needed\] 2026-12-06 · /);
    expect(email.text.length).toBeGreaterThan(20);
    expect(email.html).toContain("<p>");
  });
});
