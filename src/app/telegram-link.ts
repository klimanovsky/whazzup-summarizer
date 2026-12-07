/**
 * Links the Telegram chat that receives messages, once (SPEC §4.6).
 * The chat ID is state, not a setting, so it lives in the store.
 */
import { telegramConnected } from "../core/telegram.js";
import type { TelegramBot } from "../notify/telegram.js";
import type { Store } from "../store/store.js";
import type { Logger } from "./ingest.js";

export const TELEGRAM_CHAT_KEY = "telegram_chat_id";

export interface LinkDeps {
  store: Pick<Store, "getState" | "setState">;
  bot: TelegramBot;
  language: string;
  newCode(): string;
  /** Shows the start link to the user (terminal now, dashboard later). */
  print(line: string): void;
  log: Logger;
  signal?: AbortSignal;
}

/** Returns the linked chat, first waiting for the user to press Start if there is none. */
export async function ensureTelegramChat(deps: LinkDeps): Promise<number> {
  const saved = deps.store.getState(TELEGRAM_CHAT_KEY);
  if (saved) return Number(saved);

  const username = await deps.bot.username();
  const code = deps.newCode();
  deps.print(
    `Open https://t.me/${username}?start=${code} and press Start to receive messages in Telegram.`,
  );
  const chatId = await deps.bot.waitForStart(code, deps.signal);
  deps.store.setState(TELEGRAM_CHAT_KEY, String(chatId));
  deps.log.info("telegram_linked", {});
  try {
    await deps.bot.notifier(chatId).send(telegramConnected(deps.language));
  } catch {
    deps.log.warn("telegram_confirm_failed", {});
  }
  return chatId;
}
