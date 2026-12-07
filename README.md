# whazzup-summarizer

Daily digests and urgent alerts from selected WhatsApp groups, delivered to your email.

Built for busy parents with many school and kindergarten groups: every evening you get a summary with action items, a follow-up later if something new came in, and an immediate email during the day when something needs your action soon (register by tomorrow, send a signed permission, pay a fee).

> **Status:** early development. Not usable yet.

## How it works

- Runs on your Mac as a background service with a local dashboard for settings.
- Connects to your WhatsApp as a linked device (like WhatsApp Web) using [Baileys](https://github.com/WhiskeySockets/Baileys), **read-only**: it never sends messages.
- Summarizes with Claude (Anthropic API) and sends emails through Gmail.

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
pnpm start     # full service (needs ANTHROPIC_API_KEY, WAD_GMAIL_USER, WAD_GMAIL_APP_PASSWORD)
```

`pnpm dev` keeps its data in `~/Library/Application Support/whazzup-summarizer/` (override with `WAD_DATA_DIR`). To select groups before the dashboard exists, put `{"groups": ["Group name or id"]}` in `config.json` there.
