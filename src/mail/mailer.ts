/**
 * Email sending through Gmail SMTP with an App Password (SPEC §4.6).
 * The password comes from the Keychain or environment, never from config files.
 */
import nodemailer from "nodemailer";
import type { Email } from "../core/render.js";

export interface Mailer {
  send(email: Email): Promise<void>;
}

/** The part of a Nodemailer transport this module uses (lets tests use a fake). */
export interface TransportLike {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<unknown>;
}

const ATTEMPTS = 3;

export function gmailTransport(user: string, appPassword: string): TransportLike {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass: appPassword },
  });
}

export function createSmtpMailer(
  addresses: { user: string; to: string },
  transport: TransportLike,
  retryDelayMs = 5_000,
): Mailer {
  return {
    async send(email) {
      for (let attempt = 1; ; attempt++) {
        try {
          await transport.sendMail({
            from: `WhatsApp digest <${addresses.user}>`,
            to: addresses.to,
            subject: email.subject,
            text: email.text,
            html: email.html,
          });
          return;
        } catch (error) {
          if (attempt >= ATTEMPTS) throw error;
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
        }
      }
    },
  };
}
