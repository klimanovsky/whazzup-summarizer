/**
 * Telegram Bot API adapter (SPEC §4.6; ADR 0002): sends messages to the linked chat and links
 * the chat once with a `/start <code>` deep link. Uses the built-in fetch, no extra library.
 *
 * The bot token is part of every request URL, so URLs, response bodies and Telegram's error
 * descriptions never go into errors or logs: only the method name and the status code.
 */
import { randomBytes } from "node:crypto";
import { findStartChat, type OutgoingMessage, type TelegramUpdate } from "../core/telegram.js";

export interface Notifier {
  /** Sends every part in order. Throws `DeliveryError` with the parts not delivered. */
  send(message: OutgoingMessage): Promise<void>;
}

export interface TelegramBot {
  /** The bot's @username, for the `https://t.me/<username>?start=<code>` link. */
  username(): Promise<string>;
  /** Waits until a private chat sends `/start <code>`; returns that chat's ID. */
  waitForStart(code: string, signal?: AbortSignal): Promise<number>;
  notifier(chatId: number): Notifier;
}

export interface HttpResponse {
  status: number;
  json(): Promise<unknown>;
}

/** The subset of `fetch` this module uses (lets tests use a fake). */
export type FetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<HttpResponse>;

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    /** HTTP or Bot API error code; 0 when Telegram could not be reached. */
    readonly status: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Telegram ${method} failed with status ${status}`);
    this.name = "TelegramApiError";
  }
}

export class DeliveryError extends Error {
  constructor(
    /** The parts that were not delivered; earlier parts were. */
    readonly remaining: OutgoingMessage,
    cause: TelegramApiError,
  ) {
    super(`${remaining.parts.length} part(s) of a ${remaining.kind} message not delivered`, {
      cause,
    });
    this.name = "DeliveryError";
  }
}

/** A one-time code for the `/start` link: 16 random bytes, URL-safe. */
export function newLinkCode(): string {
  return randomBytes(16).toString("base64url");
}

const ATTEMPTS = 3;
const MAX_RATE_LIMIT_WAIT_S = 60;
const REQUEST_TIMEOUT_MS = 30_000;

interface ApiReply {
  ok?: boolean;
  result?: unknown;
  error_code?: number;
  parameters?: { retry_after?: number };
}

const retryable = (e: TelegramApiError) => e.status === 0 || e.status === 429 || e.status >= 500;

export function createTelegramBot(
  token: string,
  options: {
    fetch?: FetchLike;
    sleep?: (ms: number) => Promise<void>;
    retryDelayMs?: number;
    pollTimeoutSeconds?: number;
  } = {},
): TelegramBot {
  const fetchFn: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const sleep = options.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const retryDelayMs = options.retryDelayMs ?? 5_000;
  const pollTimeout = options.pollTimeoutSeconds ?? 30;

  async function call(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response: HttpResponse;
    let reply: ApiReply;
    try {
      response = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      reply = (await response.json()) as ApiReply;
    } catch {
      // The original error may carry the request URL, and with it the token.
      throw new TelegramApiError(method, 0);
    }
    if (!reply.ok) {
      throw new TelegramApiError(
        method,
        reply.error_code ?? response.status,
        reply.parameters?.retry_after,
      );
    }
    return reply.result;
  }

  async function sendPart(chatId: number, text: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await call("sendMessage", {
          chat_id: chatId,
          text,
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        });
        return;
      } catch (e) {
        const error = e as TelegramApiError;
        if (!retryable(error) || attempt >= ATTEMPTS) throw error;
        await sleep(
          error.status === 429 && error.retryAfterSeconds
            ? Math.min(error.retryAfterSeconds, MAX_RATE_LIMIT_WAIT_S) * 1000
            : retryDelayMs * attempt,
        );
      }
    }
  }

  return {
    async username() {
      const me = (await call("getMe", {})) as { username?: string };
      if (!me.username) throw new TelegramApiError("getMe", 0);
      return me.username;
    },

    async waitForStart(code, signal) {
      let offset: number | undefined;
      for (;;) {
        signal?.throwIfAborted();
        let updates: TelegramUpdate[];
        try {
          updates = (await call(
            "getUpdates",
            { offset, timeout: pollTimeout, allowed_updates: ["message"] },
            signal,
            (pollTimeout + 15) * 1000,
          )) as TelegramUpdate[];
        } catch (e) {
          signal?.throwIfAborted();
          const error = e as TelegramApiError;
          if (!retryable(error)) throw error;
          await sleep(retryDelayMs);
          continue;
        }
        const found = findStartChat(updates, code);
        if (found.nextOffset !== null) offset = found.nextOffset;
        if (found.chatId !== null) {
          // Acknowledge what was read so it is not delivered again; harmless if it fails.
          await call("getUpdates", { offset, timeout: 0 }).catch(() => {});
          return found.chatId;
        }
      }
    },

    notifier(chatId) {
      return {
        async send(message) {
          for (let i = 0; i < message.parts.length; i++) {
            try {
              await sendPart(chatId, message.parts[i] ?? "");
            } catch (e) {
              throw new DeliveryError(
                { kind: message.kind, parts: message.parts.slice(i) },
                e as TelegramApiError,
              );
            }
          }
        },
      };
    },
  };
}
