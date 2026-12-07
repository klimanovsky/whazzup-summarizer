import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutgoingMessage } from "../core/telegram.js";
import type { TelegramBot } from "../notify/telegram.js";
import { openStore, type Store } from "../store/store.js";
import { TELEGRAM_CHAT_KEY, ensureTelegramChat } from "./telegram-link.js";

describe("ensureTelegramChat", () => {
  let store: Store;
  let sent: { chatId: number; message: OutgoingMessage }[];
  let bot: TelegramBot & {
    username: ReturnType<typeof vi.fn>;
    waitForStart: ReturnType<typeof vi.fn>;
  };
  const print = vi.fn<(line: string) => void>();
  const log = { info: vi.fn(), warn: vi.fn() };

  const link = () =>
    ensureTelegramChat({ store, bot, language: "ru", newCode: () => "CODE1", print, log });

  beforeEach(() => {
    store = openStore(":memory:");
    sent = [];
    bot = {
      username: vi.fn(async () => "kids_digest_bot"),
      waitForStart: vi.fn(async () => 555),
      notifier: (chatId) => ({
        send: async (message) => {
          sent.push({ chatId, message });
        },
      }),
    };
    print.mockClear();
    log.info.mockClear();
    log.warn.mockClear();
  });
  afterEach(() => store.close());

  it("uses the chat linked before without asking again", async () => {
    store.setState(TELEGRAM_CHAT_KEY, "777");
    expect(await link()).toBe(777);
    expect(bot.username).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("shows the start link, waits for /start with the code, keeps the chat and confirms", async () => {
    expect(await link()).toBe(555);
    expect(print).toHaveBeenCalledWith(
      expect.stringContaining("https://t.me/kids_digest_bot?start=CODE1"),
    );
    expect(bot.waitForStart).toHaveBeenCalledWith("CODE1", undefined);
    expect(store.getState(TELEGRAM_CHAT_KEY)).toBe("555");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.chatId).toBe(555);
    expect(sent[0]?.message.kind).toBe("connected");
    expect(log.info).toHaveBeenCalledWith("telegram_linked", {});
  });

  it("keeps the link even if the confirmation cannot be sent", async () => {
    bot.notifier = () => ({
      send: async () => {
        throw new Error("offline");
      },
    });
    expect(await link()).toBe(555);
    expect(store.getState(TELEGRAM_CHAT_KEY)).toBe("555");
    expect(log.warn).toHaveBeenCalledWith("telegram_confirm_failed", {});
  });

  it("stores nothing when waiting fails or is cancelled", async () => {
    bot.waitForStart.mockRejectedValueOnce(new Error("cancelled"));
    await expect(link()).rejects.toThrow("cancelled");
    expect(store.getState(TELEGRAM_CHAT_KEY)).toBeNull();
  });
});
