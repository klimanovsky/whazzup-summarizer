# WhatsApp Group Digest — Specification

Status: draft v0.9 (2026-12-07). Source of truth for behavior. Any behavior change updates this spec first.
Superseded approach: Android notification reader — see `docs/adr/0001-whatsapp-access.md`.

## 1. Purpose

Parents belong to many noisy WhatsApp groups (school, kindergarten, clubs), often without icons, where important action items get lost. This service reads selected groups and delivers to the user's Telegram:

- **Daily digest** at a configurable time (default 21:00): per-group summary plus action items.
- **Follow-up** at a configurable time (default 23:00): only if something important arrived after the digest.
- **Urgent alerts** during the day: hourly checks; immediate message when a time-critical action item appears (register for an event, send a signed permission, pay by tomorrow).

The output channel is a Telegram bot the user creates for themselves: instant push on the phone, and the service never needs the user's email password (ADR 0002). Email may return later (§7).

## 2. Hard constraints

1. **Connection.** The service links to the user's personal WhatsApp account as a _linked device_ (like WhatsApp Web) using the open-source Baileys library. This is not an official WhatsApp API; the user accepted the risk of account restrictions. To minimize risk the service is **read-only**:
   - never sends messages, reactions, statuses or presence updates; the only outgoing actions allowed are read receipts for monitored groups (§5.3) and the protocol traffic Baileys needs to stay connected;
   - presence is always "unavailable" (the phone keeps showing notifications);
   - no bulk history scraping beyond what WhatsApp syncs to a new linked device.
     A code-level guard enforces this: the socket wrapper exposes no send method, and a test fails if one is added.
2. **Local first.** Runs on the user's Mac. Outbound network: WhatsApp, the LLM API, the Telegram Bot API. Later move to a small server must need configuration only.
3. **Bounded cost.** LLM is called only when there are new messages. A hard daily spend cap is enforced in the service, in addition to the monthly limit in the Anthropic Console.
4. **Privacy.** Message content leaves the machine only to the LLM API and the user's chat with their own Telegram bot (kept on Telegram's servers; bot chats are not end-to-end encrypted). No analytics, no content in logs, no secrets in the repository. Session keys and the database stay in a local data directory outside the repo.
5. **Open-source ready.** All user-specific values are settings, not code.

## 3. Settings (edited in the dashboard, stored in `config.json` in the data directory, validated on save and on start)

| Setting                 | Default           | Notes                                                                    |
| ----------------------- | ----------------- | ------------------------------------------------------------------------ |
| `groups`                | none              | Group names or IDs; `wad groups` lists the account's groups to pick from |
| `language`              | ru                | Output language; group content may be any language (mostly Hebrew)       |
| `timezone`              | Asia/Jerusalem    | IANA name                                                                |
| `digest_time`           | 21:00             |                                                                          |
| `followup_time`         | 23:00             | `off` to disable                                                         |
| `urgent_check_interval` | 60m               |                                                                          |
| `urgent_window`         | 07:00–23:00       | Outside it, urgent items wait for the window start                       |
| `mark_as_read`          | after_capture     | `after_capture` / `after_digest` / `never`                               |
| `models.triage`         | claude-haiku-5-5  | Cheap, hourly                                                            |
| `models.digest`         | claude-sonnet-5-5 | Quality for the evening summary                                          |
| `budget.daily_usd`      | 0.50              | Hard stop; a notice message is sent once when reached                    |

Secrets (Anthropic API key, Telegram bot token) come from the macOS Keychain, or environment variables on a server. Never from `config.json`. Until the dashboard exists (milestone 4), the service reads them from `ANTHROPIC_API_KEY` and `WAD_TELEGRAM_BOT_TOKEN`. The Telegram chat to deliver to is linked once (§4.6) and kept in the database, not in settings.

## 4. Components (Node.js LTS, TypeScript, SQLite)

```
Baileys socket ─► Ingest ─► SQLite (messages, groups, items, alerts, spend, runs)
                    └─► read receipts (monitored groups only)
Scheduler ─► hourly: Triage (LLM) ─► Telegram 🚨 urgent
          ─► digest_time: Digest (LLM) ─► Telegram 📋 digest
          ─► followup_time: Follow-up (LLM) ─► Telegram 🌙 follow-up (only if needed)
```

- `wa/` — the only module that imports Baileys. Read-only wrapper: connect, QR pairing, group list, message events, read receipts.
- `core/` — pure logic: message normalization, dedup, scheduling rules, catch-up after sleep, prompt building, item fingerprinting, budget. Fully unit-tested, no I/O.
- `llm/` — Anthropic SDK behind an interface; structured JSON output.
- `notify/` — Telegram Bot API (HTTPS, no extra library) behind an interface.
- `web/` — local dashboard (§4.8).
- `cli/` — minimal: `wad install`, `wad uninstall`, `wad run`, `wad open` (opens the dashboard). Everything else is in the dashboard. During development, `pnpm dev` links WhatsApp in the terminal and prints groups and counts (never message text).

### 4.1 Ingest

**Group selection.** Each entry of `groups` matches a group by its WhatsApp ID (`...@g.us`) or by its name (case-insensitive, Unicode-normalized, surrounding spaces ignored). An entry that matches no group, or a name shared by several groups, selects nothing and is reported in the dashboard (the user then picks by ID).

**What is stored.** Only messages from selected groups (IDs ending in `@g.us`); never private chats, status updates or broadcasts. Per message:

| Field                          | Notes                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| group ID, message ID           | Primary key; a repeated delivery of the same message is ignored                                                              |
| sender ID, sender display name | Display name may be missing                                                                                                  |
| from me                        | The owner's own messages are kept as context                                                                                 |
| timestamp                      | Seconds since epoch, as sent by WhatsApp                                                                                     |
| kind                           | `text`, `image`, `video`, `document`, `audio`, `sticker`, `poll`, `location`, `contact`, `other`                             |
| text                           | Text or caption; poll question and options; document file name; location name; contact name. Empty for media without caption |
| quoted message ID              | When the message replies to another one                                                                                      |
| edited at / deleted            | Edits replace the text; deletions keep the row, mark it deleted and clear the text                                           |
| read receipt sent              | See §4.3                                                                                                                     |

Media files are not downloaded. Reactions are ignored. Wrapped messages (disappearing, view-once, document with caption) are unwrapped.

**History.** Messages WhatsApp delivers late (after sleep or reconnection) are stored like live ones. Of the history WhatsApp sends when the device is first linked, only messages from the last 24 hours are stored.

**Connection.** Reconnect with backoff. If the session is logged out (QR needed), send one `⚠️ Re-link WhatsApp` message with instructions. A request to WhatsApp that a disconnect interrupts (the connection drops while the request is in flight) fails without crashing the service: going invisible still completes the connection, a failed group refresh is logged, and an error no code catches (for example one raised inside the WhatsApp library) is logged as a warning with its type only, and the service keeps running and reconnects.

**Linking.** While no session is linked, WhatsApp offers a few QR codes in turn (about a minute in total). If none is scanned, the linking attempt ends: the service does not crash, it says the QR code was not scanned in time and how to get a new one, and exits. Likewise, if the connection ends and will not be retried (for example another client took over the session), the service reports it and exits instead of crashing.

### 4.2 Scheduling and sleep

- All times are local to `timezone` (daylight saving time included).
- Jobs are idempotent and keyed by (job, local date). The scheduler checks every minute and on wake.
- **Digest:** due when the most recent `digest_time` occurrence has passed and has not run. Missed occurrences are not replayed one by one: a late digest covers everything since the previous one (e.g. a 21:00 digest runs at 21:40 if the Mac woke then, or at 07:00 the next morning). Occurrences before the service was first started are never due.
- **Follow-up:** due for a date when that date's digest has run, its `followup_time` has passed, and it has not run. A follow-up is never sent before its digest.
- **Urgent check:** due when the local time is inside `urgent_window` and at least `urgent_check_interval_minutes` have passed since the previous check. Outside the window no checks run; the first check after the window opens picks up what arrived overnight.
- Recommended: keep the Mac awake on power (documented setup); the service also holds a `caffeinate` assertion while running.

### 4.3 Mark as read

Send read receipts for ingested messages of monitored groups, according to `mark_as_read`. Never for other chats.

- `after_capture`: right after messages are stored; receipts that failed are retried when WhatsApp reconnects.
- `after_digest`: only after the evening digest is sent; never on connect or reconnect.
- `never`: no receipts at all.

### 4.4 Urgent triage

- Runs each interval only if there are new, untriaged messages.
- Input: new messages plus recent context from the same group.
- Output (structured JSON): items `{group, title, action, deadline, urgency: urgent|normal, source_message_ids}`.
- **Urgent** = needs the user's action within ~48 hours, a same/next-day schedule change, or safety. Examples: registration deadline, permission slip, payment due, "bring X tomorrow", class cancelled tomorrow.
- Each urgent item is sent once (dedup by fingerprint); several items in one run share one message.

### 4.5 Digest and follow-up

- Digest covers messages since the previous digest. Order: action items with deadlines (all groups), then a section per group with the group name prominent, a short summary and notable messages. Key items keep a short original-language quote.
- Follow-up covers messages since the digest; sent only if it has at least one action item.
- No messages: one-line "nothing new" digest (setting: send or skip).

### 4.6 Telegram

- **Bot.** The user creates their own bot with @BotFather and gives the service its token. The token controls only that bot, never the user's Telegram account.
- **Linking the chat.** While no chat is linked, the service makes a random one-time code and shows the link `https://t.me/<bot>?start=<code>`. Pressing Start in a private chat with the bot sends `/start <code>`; the service keeps that chat's ID and confirms with a short message. Any other message, including `/start` without the right code, is ignored. Once linked, the service only sends; it does not read the chat.
- **Messages.** A header line with an emoji, the kind and the local date: `🚨` urgent (plus group names), `📋` digest, `🌙` follow-up, `⚠️` action needed. Telegram HTML formatting (bold, italics, quotes); all model output is escaped. Hebrew and other right-to-left text is laid out by Telegram.
- Fixed labels (headings, "deadline", "nothing new") are translated for Russian, English and Hebrew; other languages use English labels, while the model writes the content in the configured language.
- Every digest, follow-up and urgent message ends with a short footer: period covered, number of messages read, and today's model spend.
- **Length.** A message longer than Telegram's limit (4096 characters) is split into several, between items or groups, never inside formatting.
- **Delivery.** Failed sends retry with backoff (and wait as long as Telegram asks when rate-limited). Parts not delivered are queued, sent again later and never dropped silently; parts already delivered are not repeated.

### 4.7 Cost control

- Prices per million tokens (2026-11), input / output / cache read: Haiku 5.5 $0.10 / $0.50 / $0.01; Sonnet 5.5 $2 / $10 / $0.10; Opus 5.5 $4 / $20 / $0.20. Cache writes cost 1.25× input. Only models in this table can be configured.
- Estimate for ~10 groups, ~200 messages/day: triage < $0.01/day; digest + follow-up ≈ $0.10/day. Expected ≈ $3/month.
- Spend is computed from each response's `usage` and summed per local date.
- Before each call, the worst case (input tokens counted from the prompt, priced as cache writes, plus `max_tokens` output) is checked: the call is refused if today's spend plus that worst case would exceed `budget.daily_usd`. A refused digest is retried the next day; the user gets one `⚠️ Daily budget reached` message per day.
- Stable system prompts for prompt caching.

### 4.8 Local dashboard

- Served by the service at `http://localhost:4747`, bound to `127.0.0.1` only. Protected by a random token stored in the Keychain; `wad open` opens the dashboard with it.
- **Status:** WhatsApp connected / needs re-link, Telegram linked, last message received, next scheduled runs, LLM spend today and this month vs budget, last messages sent.
- **Link WhatsApp:** shows the QR code for pairing; unlink button.
- **Link Telegram:** shows the bot link to press Start (§4.6); unlink button.
- **Groups:** list of the account's groups with checkboxes and a search box; per group: last activity.
- **Settings:** every §3 setting with form controls (language and timezone as dropdowns, times as time pickers). Validation errors shown inline.
- **Secrets:** fields for the Anthropic API key and Telegram bot token; written to the Keychain, never shown again.
- **Actions:** "Send test message", "Send digest now", "Run urgent check now", "Preview digest" (shown in the page, not sent).
- No message content is shown except in the digest preview.
- Simple server-rendered pages, no build step for the frontend.

### 4.9 Install and run on macOS

- One-time install: one terminal command (documented in README) installs the service and registers a **launchd LaunchAgent**; the dashboard then opens in the browser. No further terminal use.
- The LaunchAgent starts the service at login and restarts it if it crashes. Logs (no message content) go to `~/Library/Logs/whazzup-summarizer/`.
- Data directory: `~/Library/Application Support/whazzup-summarizer/` (session keys, SQLite DB, config).
- When the Mac sleeps the service pauses; on wake it reconnects and catches up (§4.2).
- `wad uninstall` removes the LaunchAgent; data is kept unless `--purge`.

## 5. Development process

- **Spec-driven:** every feature starts with a spec change with acceptance criteria.
- **TDD:** a failing test precedes every behavior change (Vitest). Baileys, LLM, Telegram and clock are faked in tests; tests never hit real services.
- **Git:** protected `main`; branches and pull requests; green CI required to merge.
- **CI (GitHub Actions):** typecheck, ESLint, Prettier check, tests, coverage gate (≥ 85% on `core/`), dependency audit, secret scan, read-only guard test.
- **CD:** a version tag builds and publishes a release; the Mac service updates itself from the latest release on restart (opt-in).
- **AI guardrails (`CLAUDE.md`):** never add send capabilities to `wa/`; never commit secrets or real message data; never log message content; never weaken or skip tests to get green; update this spec with every behavior change.

## 6. Milestones

1. Spec, repository, CI skeleton, guardrails.
2. Ingest: linking, group selection, storage, read receipts, reconnect.
3. Triage, digest, follow-up, delivery (Telegram), budget, catch-up after sleep.
4. Dashboard, macOS service (launchd), install script, release pipeline.

## 7. Open questions

- Email as a second channel: through a mail-sending service API (e.g. Resend) or Google sign-in with send-only permission. Never with the user's Gmail password.
- Whether to download and describe images (e.g. a photo of a permission form). Off in v1; cost impact to be measured.
