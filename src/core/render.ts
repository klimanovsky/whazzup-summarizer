/**
 * Email rendering (SPEC §4.6). Pure. All model output is HTML-escaped.
 */
import type { DigestResult } from "./prompts.js";

export interface Email {
  subject: string;
  text: string;
  html: string;
}

export interface Footer {
  from: string;
  to: string;
  messages: number;
  spentTodayUsd: number;
}

export interface ActionItem {
  group: string;
  title: string;
  action: string;
  deadline: string | null;
}

interface Labels {
  urgent: string;
  actionItems: string;
  groups: string;
  deadline: string;
  nothingNew: string;
  warnings: string;
  footer: (f: Footer) => string;
  relinkTitle: string;
  relinkBody: string;
  budgetTitle: string;
  budgetBody: string;
}

const LABELS: Record<"en" | "ru" | "he", Labels> = {
  en: {
    urgent: "Urgent",
    actionItems: "Action items",
    groups: "By group",
    deadline: "Deadline",
    nothingNew: "No new messages in your groups.",
    warnings: "Please note",
    footer: (f) =>
      `Period: ${f.from} to ${f.to}. Messages read: ${f.messages}. AI cost today: $${f.spentTodayUsd.toFixed(2)}.`,
    relinkTitle: "Re-link WhatsApp",
    relinkBody:
      "WhatsApp disconnected this service. Open the dashboard and scan the new QR code with WhatsApp on your phone (Settings, Linked devices, Link a device). Until then no messages are read.",
    budgetTitle: "Daily budget reached",
    budgetBody:
      "Today's AI budget is used up, so some checks were skipped. They resume tomorrow. You can raise the daily budget in the dashboard.",
  },
  ru: {
    urgent: "Срочно",
    actionItems: "Что нужно сделать",
    groups: "По группам",
    deadline: "Срок",
    nothingNew: "Новых сообщений нет.",
    warnings: "Обратите внимание",
    footer: (f) =>
      `Период: ${f.from} — ${f.to}. Прочитано сообщений: ${f.messages}. Расход на ИИ сегодня: $${f.spentTodayUsd.toFixed(2)}.`,
    relinkTitle: "Нужно заново привязать WhatsApp",
    relinkBody:
      "WhatsApp отключил сервис. Откройте дашборд и отсканируйте новый QR-код в WhatsApp на телефоне (Настройки, Связанные устройства, Привязка устройства). До этого сообщения не читаются.",
    budgetTitle: "Дневной бюджет исчерпан",
    budgetBody:
      "Бюджет на ИИ на сегодня исчерпан, часть проверок пропущена. Завтра всё возобновится. Дневной бюджет можно увеличить в дашборде.",
  },
  he: {
    urgent: "דחוף",
    actionItems: "מה צריך לעשות",
    groups: "לפי קבוצה",
    deadline: "עד",
    nothingNew: "אין הודעות חדשות.",
    warnings: "שימו לב",
    footer: (f) =>
      `תקופה: ${f.from} עד ${f.to}. הודעות שנקראו: ${f.messages}. עלות בינה מלאכותית היום: $${f.spentTodayUsd.toFixed(2)}.`,
    relinkTitle: "יש לחבר מחדש את WhatsApp",
    relinkBody:
      "WhatsApp ניתק את השירות. פתחו את לוח הבקרה וסרקו את קוד ה-QR החדש ב-WhatsApp בטלפון (הגדרות, מכשירים מקושרים, קישור מכשיר).",
    budgetTitle: "התקציב היומי נוצל",
    budgetBody: "התקציב היומי לבינה מלאכותית נוצל, וחלק מהבדיקות דולגו. הן יתחדשו מחר.",
  },
};

function labelsFor(language: string): { labels: Labels; dir: "rtl" | "ltr" } {
  const key = language.toLowerCase().slice(0, 2);
  if (key === "ru") return { labels: LABELS.ru, dir: "ltr" };
  if (key === "he") return { labels: LABELS.he, dir: "rtl" };
  return { labels: LABELS.en, dir: "ltr" };
}

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function page(dir: "rtl" | "ltr", body: string): string {
  return `<!DOCTYPE html><html><body dir="${dir}" style="font-family:-apple-system,Segoe UI,Arial,sans-serif;line-height:1.45;max-width:680px">${body}</body></html>`;
}

function itemsText(items: ActionItem[], l: Labels): string[] {
  return items.map(
    (i) =>
      `• [${i.group}] ${i.title}: ${i.action}${i.deadline ? ` (${l.deadline}: ${i.deadline})` : ""}`,
  );
}

function itemsHtml(items: ActionItem[], l: Labels): string {
  const li = items.map(
    (i) =>
      `<li><b>${esc(i.title)}</b> <small>[${esc(i.group)}]</small><br>${esc(i.action)}${
        i.deadline ? `<br><small>${esc(l.deadline)}: ${esc(i.deadline)}</small>` : ""
      }</li>`,
  );
  return `<ul>${li.join("")}</ul>`;
}

function uniqueGroups(items: ActionItem[]): string {
  return [...new Set(items.map((i) => i.group))].join(", ");
}

export function renderUrgent(input: {
  items: ActionItem[];
  language: string;
  date: string;
  footer: Footer;
}): Email {
  const { labels: l, dir } = labelsFor(input.language);
  const footer = l.footer(input.footer);
  return {
    subject: `[URGENT] ${input.date} · ${uniqueGroups(input.items)}`,
    text: [l.urgent, "", ...itemsText(input.items, l), "", footer].join("\n"),
    html: page(
      dir,
      `<h2>${esc(l.urgent)}</h2>${itemsHtml(input.items, l)}<hr><small>${esc(footer)}</small>`,
    ),
  };
}

export function renderDigest(input: {
  result: DigestResult | null;
  mode: "digest" | "followup";
  language: string;
  date: string;
  footer: Footer;
  warnings: string[];
}): Email {
  const { labels: l, dir } = labelsFor(input.language);
  const tag = input.mode === "digest" ? "[Digest]" : "[Follow-up]";
  const footer = l.footer(input.footer);
  const warningsText = input.warnings.length ? [`${l.warnings}:`, ...input.warnings, ""] : [];
  const warningsHtml = input.warnings.length
    ? `<p><b>${esc(l.warnings)}:</b><br>${input.warnings.map(esc).join("<br>")}</p>`
    : "";
  const r = input.result;

  if (!r) {
    return {
      subject: `${tag} ${input.date} · nothing new`,
      text: [l.nothingNew, "", ...warningsText, footer].join("\n"),
      html: page(
        dir,
        `<p>${esc(l.nothingNew)}</p>${warningsHtml}<hr><small>${esc(footer)}</small>`,
      ),
    };
  }

  const text: string[] = [...warningsText];
  let html = warningsHtml;
  if (r.action_items.length) {
    text.push(l.actionItems, ...itemsText(r.action_items, l), "");
    html += `<h2>${esc(l.actionItems)}</h2>${itemsHtml(r.action_items, l)}`;
  }
  if (r.groups.length) {
    text.push(l.groups);
    html += `<h2>${esc(l.groups)}</h2>`;
    for (const g of r.groups) {
      text.push("", `== ${g.group} ==`, g.summary);
      html += `<h3>${esc(g.group)}</h3><p>${esc(g.summary)}</p>`;
      if (g.highlights.length) {
        html += "<ul>";
        for (const h of g.highlights) {
          text.push(`• ${h.text}${h.quote ? `\n  «${h.quote}»` : ""}`);
          html += `<li>${esc(h.text)}${h.quote ? `<blockquote dir="auto">${esc(h.quote)}</blockquote>` : ""}</li>`;
        }
        html += "</ul>";
      }
    }
    text.push("");
  }
  text.push(footer);
  html += `<hr><small>${esc(footer)}</small>`;
  return {
    subject: `${tag} ${input.date} · ${r.action_items.length} action item(s)`,
    text: text.join("\n"),
    html: page(dir, html),
  };
}

export function renderNotice(input: {
  kind: "relink" | "budget";
  language: string;
  date: string;
}): Email {
  const { labels: l, dir } = labelsFor(input.language);
  const title = input.kind === "relink" ? l.relinkTitle : l.budgetTitle;
  const body = input.kind === "relink" ? l.relinkBody : l.budgetBody;
  return {
    subject: `[Action needed] ${input.date} · ${title}`,
    text: `${title}\n\n${body}`,
    html: page(dir, `<h2>${esc(title)}</h2><p>${esc(body)}</p>`),
  };
}
