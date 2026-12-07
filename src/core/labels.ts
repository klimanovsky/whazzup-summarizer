/**
 * Fixed labels shared by the message renderers (SPEC §4.6). Pure.
 */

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

export interface Labels {
  urgent: string;
  digestTitle: string;
  followupTitle: string;
  connected: string;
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

export const LABELS: Record<"en" | "ru" | "he", Labels> = {
  en: {
    urgent: "Urgent",
    digestTitle: "Digest",
    followupTitle: "Follow-up",
    connected:
      "Connected. Urgent alerts and digests from your WhatsApp groups will arrive in this chat.",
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
    digestTitle: "Сводка",
    followupTitle: "Дополнение",
    connected: "Подключено. Сюда будут приходить срочные уведомления и сводки из групп WhatsApp.",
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
    digestTitle: "סיכום",
    followupTitle: "עדכון",
    connected: "מחובר. התראות דחופות וסיכומים מקבוצות WhatsApp יגיעו לצ'אט הזה.",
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

export function labelsFor(language: string): { labels: Labels; dir: "rtl" | "ltr" } {
  const key = language.toLowerCase().slice(0, 2);
  if (key === "ru") return { labels: LABELS.ru, dir: "ltr" };
  if (key === "he") return { labels: LABELS.he, dir: "rtl" };
  return { labels: LABELS.en, dir: "ltr" };
}

/** Escapes text for HTML (email) and Telegram HTML alike. */
export function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
