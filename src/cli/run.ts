/**
 * The service: WhatsApp ingest + scheduler + Telegram delivery (SPEC §4). Started by `pnpm start`
 * (later by the launchd agent). Logs events and counts only, never message text.
 *
 * Secrets until the dashboard stores them in the Keychain (SPEC §4.8):
 *   ANTHROPIC_API_KEY, WAD_TELEGRAM_BOT_TOKEN
 * On first start it shows a Telegram link to press Start (SPEC §4.6).
 * Data directory: WAD_DATA_DIR, default ~/Library/Application Support/whazzup-summarizer
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import QRCode from "qrcode";
import { createIngest } from "../app/ingest.js";
import { createJobs } from "../app/jobs.js";
import { createLlmRunner } from "../app/llm-runner.js";
import { installRejectionGuard } from "../app/rejections.js";
import { createScheduler } from "../app/scheduler.js";
import { parseConfig } from "../core/config.js";
import { createAnthropicClient } from "../llm/anthropic.js";
import { openStore } from "../store/store.js";
import { baileysSocketFactory } from "../wa/baileys.js";
import { createConnection } from "../wa/connection.js";
import { linkTelegram } from "./telegram-setup.js";

const TICK_MS = 60_000;
const out = (line: string) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    out(`Missing environment variable ${name}`);
    process.exit(1);
  }
  return value;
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
const config = parsed.config;
const apiKey = requireEnv("ANTHROPIC_API_KEY");
const telegramToken = requireEnv("WAD_TELEGRAM_BOT_TOKEN");

const now = () => Math.floor(Date.now() / 1000);
const log = {
  info: (event: string, fields?: object) => out(`${event} ${JSON.stringify(fields ?? {})}`),
  warn: (event: string, fields?: object) => out(`WARN ${event} ${JSON.stringify(fields ?? {})}`),
};
installRejectionGuard(process, log);

const store = openStore(join(dataDir, "messages.sqlite"));
const notifier = await linkTelegram({
  token: telegramToken,
  store,
  language: config.language,
  log,
  out,
});
const llm = createLlmRunner({
  client: createAnthropicClient(apiKey),
  store,
  config: () => config,
  now,
  log,
});

// `connection` is assigned below; handlers only run after start().
// eslint-disable-next-line prefer-const
let connection: ReturnType<typeof createConnection>;
const ingest = createIngest({
  store,
  markRead: (keys) => connection.markRead(keys),
  listGroups: () => connection.listGroups(),
  config: () => config,
  now,
  log,
});
const jobs = createJobs({
  store,
  llm,
  notifier,
  config: () => config,
  now,
  log,
  selectedGroups: () => ingest.selectedGroups(),
  flushReceipts: () => ingest.flushReceipts(),
});
const scheduler = createScheduler({ store, config: () => config, now, jobs, log });

connection = createConnection(baileysSocketFactory, join(dataDir, "auth"), {
  onQr(qr) {
    void QRCode.toString(qr, { type: "terminal", small: true }).then((code) => {
      out("Scan with WhatsApp on your phone: Settings, Linked devices, Link a device");
      process.stdout.write(`${code}\n`);
    });
  },
  onStatus(status) {
    log.info("whatsapp_status", { status });
    if (status === "open") {
      jobs.connectionRestored();
      void ingest
        .refreshGroups()
        .then(() => ingest.resumeReceipts())
        .then(() => scheduler.tick())
        .catch(() => log.warn("groups_refresh_failed"));
    }
    if (status === "logged_out") void jobs.notifyRelink();
    if (status === "qr_expired") {
      out("The QR code was not scanned in time. Run `pnpm start` again to get a new one.");
      shutdown(1);
    }
    if (status === "stopped") {
      out("The WhatsApp connection ended and will not be retried. Run `pnpm start` again.");
      shutdown(1);
    }
  },
  onMessages(messages, source) {
    void ingest.handleMessages(messages, source);
  },
});

const timer = setInterval(() => void scheduler.tick(), TICK_MS);

function shutdown(code = 0) {
  clearInterval(timer);
  void connection.stop().finally(() => {
    store.close();
    process.exit(code);
  });
}
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

await connection.start();
