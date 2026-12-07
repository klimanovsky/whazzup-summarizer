import { describe, expect, it, vi } from "vitest";
import {
  DeliveryError,
  createTelegramBot,
  newLinkCode,
  type FetchLike,
  type HttpResponse,
} from "./telegram.js";

const TOKEN = "123456:SECRET-token";

type Reply = { status?: number; body: unknown } | Error;

/** A fake Bot API: each call takes the next reply for its method. */
function fakeApi(replies: Record<string, Reply[]>) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const fetch = vi.fn<FetchLike>(async (url, init) => {
    const method = url.slice(url.lastIndexOf("/") + 1);
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/${method}`);
    expect(init.method).toBe("POST");
    calls.push({ method, params: JSON.parse(init.body) as Record<string, unknown> });
    const reply = replies[method]?.shift();
    if (!reply) throw new Error(`unexpected call: ${method}`);
    if (reply instanceof Error) throw reply;
    const response: HttpResponse = {
      status: reply.status ?? 200,
      json: async () => reply.body,
    };
    return response;
  });
  return { fetch, calls };
}

const ok = (result: unknown = true): Reply => ({ body: { ok: true, result } });
const fail = (status: number, retryAfter?: number): Reply => ({
  status,
  body: {
    ok: false,
    error_code: status,
    description: "secret details",
    ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}),
  },
});

function bot(replies: Record<string, Reply[]>) {
  const api = fakeApi(replies);
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
  const b = createTelegramBot(TOKEN, { fetch: api.fetch, sleep, retryDelayMs: 1000 });
  return { bot: b, sleep, ...api };
}

const message = { kind: "digest" as const, parts: ["part one", "part two"] };

describe("Telegram notifier", () => {
  it("sends each part as HTML to the linked chat without link previews", async () => {
    const { bot: b, calls } = bot({ sendMessage: [ok(), ok()] });
    await b.notifier(555).send(message);
    expect(calls.map((c) => c.params)).toEqual(
      ["part one", "part two"].map((text) => ({
        chat_id: 555,
        text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      })),
    );
  });

  it("retries network errors and server errors with growing pauses", async () => {
    const {
      bot: b,
      sleep,
      calls,
    } = bot({
      sendMessage: [new Error("ECONNRESET"), fail(502), ok(), ok()],
    });
    await b.notifier(555).send(message);
    expect(calls).toHaveLength(4);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
  });

  it("waits as long as Telegram asks when rate-limited", async () => {
    const { bot: b, sleep } = bot({ sendMessage: [fail(429, 7), ok(), ok()] });
    await b.notifier(555).send(message);
    expect(sleep).toHaveBeenCalledWith(7000);
  });

  it("reports the parts not delivered, without repeating delivered ones", async () => {
    const { bot: b, calls } = bot({ sendMessage: [ok(), fail(500), fail(500), fail(500)] });
    const error = await b
      .notifier(555)
      .send(message)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeliveryError);
    expect((error as DeliveryError).remaining).toEqual({ kind: "digest", parts: ["part two"] });
    expect(calls).toHaveLength(4);
  });

  it("does not retry requests Telegram rejects, and never puts the token or details in errors", async () => {
    const { bot: b, calls } = bot({ sendMessage: [fail(403)] });
    const error = await b
      .notifier(555)
      .send(message)
      .catch((e: unknown) => e);
    expect(calls).toHaveLength(1);
    const text = String(error) + String((error as Error).cause ?? "");
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("secret details");
    expect(text).toContain("403");
  });
});

describe("Telegram bot linking", () => {
  it("reads the bot's username", async () => {
    const { bot: b } = bot({ getMe: [ok({ id: 1, is_bot: true, username: "kids_digest_bot" })] });
    expect(await b.username()).toBe("kids_digest_bot");
  });

  it("waits for /start with the code, acknowledging updates on the way", async () => {
    const start = (id: number, text: string, chat: number) => ({
      update_id: id,
      message: { text, chat: { id: chat, type: "private" } },
    });
    const { bot: b, calls } = bot({
      getUpdates: [
        ok([start(1, "/start", 900)]),
        ok([]),
        ok([start(2, "/start WRONG", 901), start(3, "/start CODE1", 555)]),
        ok([]),
      ],
    });
    expect(await b.waitForStart("CODE1")).toBe(555);
    expect(calls.map((c) => c.params.offset)).toEqual([undefined, 2, 2, 4]);
    expect(calls[0]?.params).toMatchObject({ timeout: 30, allowed_updates: ["message"] });
  });

  it("keeps waiting through network errors but stops on a rejected token", async () => {
    const { bot: b, sleep } = bot({
      getUpdates: [new Error("offline"), fail(401)],
    });
    await expect(b.waitForStart("CODE1")).rejects.toThrow(/getUpdates.*401/);
    expect(sleep).toHaveBeenCalledOnce();
  });

  it("stops waiting when cancelled", async () => {
    const controller = new AbortController();
    const { bot: b, fetch } = bot({});
    fetch.mockImplementation(async () => {
      controller.abort();
      throw new Error("aborted");
    });
    await expect(b.waitForStart("CODE1", controller.signal)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("newLinkCode", () => {
  it("makes unpredictable codes Telegram accepts as a start parameter", () => {
    const a = newLinkCode();
    expect(a).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(newLinkCode()).not.toBe(a);
  });
});
