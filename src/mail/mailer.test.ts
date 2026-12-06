import { describe, expect, it, vi } from "vitest";
import { createSmtpMailer, type TransportLike } from "./mailer.js";

describe("SMTP mailer", () => {
  it("sends text and HTML from and to the configured addresses", async () => {
    const transport: TransportLike = { sendMail: vi.fn(async () => ({})) };
    const mailer = createSmtpMailer({ user: "me@gmail.com", to: "me@gmail.com" }, transport);
    await mailer.send({ subject: "[Digest] x", text: "t", html: "<p>h</p>" });
    expect(transport.sendMail).toHaveBeenCalledWith({
      from: "WhatsApp digest <me@gmail.com>",
      to: "me@gmail.com",
      subject: "[Digest] x",
      text: "t",
      html: "<p>h</p>",
    });
  });

  it("retries transient failures and gives up after three attempts", async () => {
    const sendMail = vi
      .fn<TransportLike["sendMail"]>()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({});
    const mailer = createSmtpMailer({ user: "a@b.c", to: "a@b.c" }, { sendMail }, 0);
    await mailer.send({ subject: "s", text: "t", html: "h" });
    expect(sendMail).toHaveBeenCalledTimes(2);

    const alwaysFails = vi.fn<TransportLike["sendMail"]>().mockRejectedValue(new Error("down"));
    const failing = createSmtpMailer({ user: "a@b.c", to: "a@b.c" }, { sendMail: alwaysFails }, 0);
    await expect(failing.send({ subject: "s", text: "t", html: "h" })).rejects.toThrow("down");
    expect(alwaysFails).toHaveBeenCalledTimes(3);
  });
});
