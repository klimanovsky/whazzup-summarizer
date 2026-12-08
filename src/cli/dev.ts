/**
 * Developer smoke test: link WhatsApp, list groups, store messages of selected groups.
 * Prints group names and counts only, never message text.
 *
 *   pnpm dev                         # uses <data dir>/config.json if present
 *   WAD_DATA_DIR=./data pnpm dev     # custom data directory
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import QRCode from "qrcode";
import { createIngest } from "../app/ingest.js";
import { installRejectionGuard } from "../app/rejections.js";
import { parseConfig } from "../core/config.js";
import { openStore } from "../store/store.js";
import { baileysSocketFactory } from "../wa/baileys.js";
import { createConnection } from "../wa/connection.js";

const out = (line: string) => process.stdout.write(`${line}\n`);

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

const store = openStore(join(dataDir, "messages.sqlite"));
const log = {
  info: (event: string, fields?: object) => out(`${event} ${JSON.stringify(fields ?? {})}`),
  warn: (event: string, fields?: object) => out(`WARN ${event} ${JSON.stringify(fields ?? {})}`),
};
installRejectionGuard(process, log);

// `connection` is assigned right below; handlers only run after start().
// eslint-disable-next-line prefer-const
let connection: ReturnType<typeof createConnection>;
const ingest = createIngest({
  store,
  markRead: (keys) => connection.markRead(keys),
  listGroups: () => connection.listGroups(),
  config: () => config,
  now: () => Math.floor(Date.now() / 1000),
  log,
});

connection = createConnection(baileysSocketFactory, join(dataDir, "auth"), {
  onQr(qr) {
    void QRCode.toString(qr, { type: "terminal", small: true }).then((code) => {
      out("Scan with WhatsApp on your phone: Settings → Linked devices → Link a device");
      out(code);
    });
  },
  onStatus(status) {
    out(`status: ${status}`);
    if (status === "open") {
      void ingest
        .refreshGroups()
        .then((selection) => {
          out("Your groups (id  name):");
          for (const g of store.listGroups()) {
            out(`${selection.jids.has(g.jid) ? "*" : " "} ${g.jid}  ${g.name}`);
          }
          if (selection.unmatched.length) out(`Not found: ${selection.unmatched.join(", ")}`);
          if (selection.ambiguous.length) out(`Ambiguous: ${selection.ambiguous.join(", ")}`);
          return ingest.resumeReceipts();
        })
        .catch(() => log.warn("groups_refresh_failed"));
    }
    if (status === "logged_out") {
      out(`Logged out. Delete ${join(dataDir, "auth")} and run again to re-link.`);
      process.exit(2);
    }
    if (status === "qr_expired") {
      out("The QR code was not scanned in time. Run `pnpm dev` again to get a new one.");
      exitQuietly(1);
    }
    if (status === "stopped") {
      out("The WhatsApp connection ended and will not be retried. Run `pnpm dev` again.");
      exitQuietly(1);
    }
  },
  onMessages(messages, source) {
    void ingest.handleMessages(messages, source);
  },
});

function exitQuietly(code: number) {
  void connection.stop().finally(() => {
    store.close();
    process.exit(code);
  });
}
process.on("SIGINT", () => exitQuietly(0));

await connection.start();
