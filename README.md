# whazzup-summarizer

Daily digests and urgent alerts from selected WhatsApp groups, delivered to your Telegram.

Built for busy parents with many school and kindergarten groups: every evening you get a summary with action items, a follow-up later if something new came in, and an immediate message during the day when something needs your action soon (register by tomorrow, send a signed permission, pay a fee).

> **Status:** early development. Not usable yet.

## How it works

- Runs on your Mac as a background service with a local dashboard for settings.
- Connects to your WhatsApp as a linked device (like WhatsApp Web) using [Baileys](https://github.com/WhiskeySockets/Baileys), **read-only**: it never sends messages.
- Summarizes with Claude (Anthropic API) and sends the results to you through your own Telegram bot. No email password is needed ([ADR 0002](docs/adr/0002-telegram-delivery.md)).

> **Warning:** Baileys is not an official WhatsApp API. Using it may violate WhatsApp's terms and can lead to account restrictions. Use at your own risk.

## Documentation

- [Specification](docs/SPEC.md)
- [Architecture decisions](docs/adr/)
- [Rules for AI contributors](CLAUDE.md)

## Development

Requires Node.js 22+ and pnpm 10 (`brew install pnpm` or `corepack enable`).

```sh
pnpm install
pnpm check     # typecheck, lint, format, tests with coverage
pnpm dev       # smoke test: link WhatsApp by QR, list groups, store messages
pnpm telegram:test  # link your Telegram chat and receive sample messages (needs WAD_TELEGRAM_BOT_TOKEN)
pnpm start     # full service (needs ANTHROPIC_API_KEY, WAD_TELEGRAM_BOT_TOKEN)
```

`pnpm dev` keeps its data in `~/Library/Application Support/whazzup-summarizer/` (override with `WAD_DATA_DIR`). To select groups before the dashboard exists, put `{"groups": ["Group name or id"]}` in `config.json` there.

### Telegram bot

Messages arrive through a Telegram bot that you create for yourself. Its token controls only that bot, not your Telegram account.

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, and choose a name and a username ending in `bot`.
2. BotFather replies with a token like `123456789:AA…`. Keep it private.
3. Run `WAD_TELEGRAM_BOT_TOKEN='<token>' pnpm telegram:test`. It prints a link `https://t.me/<your bot>?start=<code>`: open it and press **Start**. The bot confirms and sends two sample messages.

The chat is remembered in the data directory, so this is needed only once. To link a different chat, delete `telegram_chat_id` from the `state` table of `messages.sqlite` (the dashboard will get an unlink button).
