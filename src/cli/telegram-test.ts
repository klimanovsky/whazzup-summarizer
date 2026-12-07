/**
 * Telegram smoke test: links the chat if needed, then sends a sample urgent alert and a sample
 * digest built from invented data, so the format can be checked without WhatsApp or the model.
 *
 *   WAD_TELEGRAM_BOT_TOKEN=... pnpm telegram:test
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseConfig } from "../core/config.js";
import { telegramDigest, telegramUrgent } from "../core/telegram.js";
import { localParts } from "../core/time.js";
import { openStore } from "../store/store.js";
import { linkTelegram } from "./telegram-setup.js";

const out = (line: string) => process.stdout.write(`${line}\n`);

const token = process.env.WAD_TELEGRAM_BOT_TOKEN;
if (!token) {
  out("Missing environment variable WAD_TELEGRAM_BOT_TOKEN (the token @BotFather gave you).");
  process.exit(1);
}

const dataDir =
  process.env.WAD_DATA_DIR ??
  join(homedir(), "Library", "Application Support", "whazzup-summarizer");
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const configPath = join(dataDir, "config.json");
const parsed = parseConfig(
  existsSync(configPath) ? (JSON.parse(readFileSync(configPath, "utf8")) as unknown) : {},
);
if (!parsed.ok) {
  for (const e of parsed.errors) out(`config.json: ${e.path || "(root)"}: ${e.message}`);
  process.exit(1);
}
const { language, timezone } = parsed.config;

const store = openStore(join(dataDir, "messages.sqlite"));
const log = {
  info: (event: string, fields?: object) => out(`${event} ${JSON.stringify(fields ?? {})}`),
  warn: (event: string, fields?: object) => out(`WARN ${event} ${JSON.stringify(fields ?? {})}`),
};
const notifier = await linkTelegram({ token, store, language, log, out });

// Invented sample data only (CLAUDE.md guardrail 2).
const date = localParts(Math.floor(Date.now() / 1000), timezone).date;
const footer = { from: `${date} 07:00`, to: `${date} 21:00`, messages: 37, spentTodayUsd: 0.04 };
const permission = {
  group: "Пример: 3Б класс",
  title: "Подписать разрешение на экскурсию",
  action: "Подписать бланк и передать учителю",
  deadline: "завтра до 08:00",
};
const samples = [
  telegramUrgent({ items: [permission], language, date, footer }),
  telegramDigest({
    result: {
      action_items: [
        { ...permission, urgency: "urgent" },
        {
          group: "Пример: футбол",
          title: "Оплатить взнос",
          action: "Перевести 150 ₪ тренеру",
          deadline: "до пятницы",
          urgency: "normal",
        },
      ],
      groups: [
        {
          group: "Пример: 3Б класс",
          summary: "В четверг экскурсия в зоопарк, сбор у школы в 08:15.",
          highlights: [{ text: "Взять обед и воду", quote: "להביא ארוחת צהריים ובקבוק מים" }],
        },
        {
          group: "Пример: футбол",
          summary: "Тренировка в среду переносится на 17:30.",
          highlights: [],
        },
      ],
      nothing_important: false,
    },
    mode: "digest",
    language,
    date,
    footer,
    warnings: [],
  }),
];
try {
  for (const message of samples) await notifier.send(message);
  out(`Sent ${samples.length} sample messages to Telegram.`);
} catch (error) {
  out(`Sending failed: ${error instanceof Error ? error.message : "unexpected error"}`);
  process.exitCode = 1;
} finally {
  store.close();
}
