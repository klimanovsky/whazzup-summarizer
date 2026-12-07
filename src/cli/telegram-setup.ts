/**
 * Terminal side of Telegram linking (SPEC §4.6), shared by `pnpm start` and `pnpm telegram:test`.
 * Ctrl+C while waiting for Start exits cleanly; any other failure explains itself and exits.
 */
import { ensureTelegramChat } from "../app/telegram-link.js";
import type { Logger } from "../app/ingest.js";
import {
  TelegramApiError,
  createTelegramBot,
  newLinkCode,
  type Notifier,
} from "../notify/telegram.js";
import type { Store } from "../store/store.js";

export async function linkTelegram(input: {
  token: string;
  store: Store;
  language: string;
  log: Logger;
  out(line: string): void;
}): Promise<Notifier> {
  const bot = createTelegramBot(input.token);
  const cancel = new AbortController();
  const stop = () => {
    cancel.abort();
    input.store.close();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const chatId = await ensureTelegramChat({
      store: input.store,
      bot,
      language: input.language,
      newCode: newLinkCode,
      print: input.out,
      log: input.log,
      signal: cancel.signal,
    });
    return bot.notifier(chatId);
  } catch (error) {
    // TelegramApiError messages hold only the method and status, never the token.
    const reason = error instanceof TelegramApiError ? error.message : "unexpected error";
    input.out(`Could not link Telegram (${reason}). Check WAD_TELEGRAM_BOT_TOKEN and try again.`);
    input.store.close();
    process.exit(1);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
