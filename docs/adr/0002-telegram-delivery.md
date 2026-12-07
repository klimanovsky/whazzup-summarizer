# ADR 0002: Deliver to Telegram instead of Gmail

Date: 2026-12-07. Status: accepted. Supersedes the "email is the only output channel" decision in SPEC v0.8.

## Context

SPEC v0.8 delivered everything by email through Gmail SMTP with an App Password. The owner does not want to give the service a Gmail password: an App Password grants full access to the mailbox, not just sending. The service is also meant to be usable by people who are not programmers, and creating an App Password (2-Step Verification, a hidden settings page) is the hardest setup step.

## Options considered

| Option                                        | Verdict                                                                                                                                                                                         |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gmail SMTP with an App Password               | Rejected by the owner: the password opens the whole mailbox.                                                                                                                                    |
| Google sign-in with the send-only Gmail scope | No password, but the app must pass Google's verification (website, privacy policy, days to weeks); until then users see an "unverified app" warning. Kept as a later option.                    |
| Mail-sending service API (e.g. Resend)        | The key can only send, never read. Needs an account with one more service; first messages may land in spam. Kept as a later option.                                                             |
| Push services (ntfy, Pushover)                | Fine for short alerts, poor for reading a long digest.                                                                                                                                          |
| Sending to oneself on WhatsApp                | Rejected: breaks the read-only rule (SPEC §2.1) and raises the risk of account restrictions.                                                                                                    |
| **Telegram bot created by the user**          | **Accepted.** No password; the bot token controls only that bot. Instant push on the phone. Free, no server: the service calls the Bot API over HTTPS. Setup with @BotFather takes two minutes. |

## Decision

Telegram is the only output channel for now (SPEC §4.6). Each user creates their own bot and gives the service its token; the chat is linked with a one-time `/start` code so that only the owner receives messages. The Gmail code and the Nodemailer dependency are removed; email may return later through one of the options above, never with the user's Gmail password.

## Consequences

- Message summaries and quotes are stored on Telegram's servers; chats with bots are not end-to-end encrypted. This replaces Gmail's servers in the privacy boundary (SPEC §2.4).
- No forwarding, snoozing or labels as in Gmail; long digests are split into several messages.
- Without a mail channel there is no fallback if Telegram is unreachable; undelivered messages wait in a queue.
