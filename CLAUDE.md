# CLAUDE.md — rules for AI contributors

This project is built entirely by AI agents. The owner does not read code, so these rules are the safety net. Follow them strictly.

## Source of truth

- `docs/SPEC.md` defines behavior. Change the spec first (in the same PR), then tests, then code.
- Architecture decisions live in `docs/adr/`. Do not reverse one without a new ADR.

## Workflow

- Never commit to `main`. Every change: new branch → pull request → green CI → owner merges.
- TDD: write a failing test first, then the minimal code to pass, then refactor.
- Keep PRs small and focused on one milestone item. PR description: what changed, which spec sections, how it was tested.
- Run `pnpm check` before pushing (typecheck, lint, format, tests with coverage).

## Hard guardrails

1. **WhatsApp is read-only.** Only `src/wa/` may import `baileys`. Never call `sendMessage`, `sendPresenceUpdate` (except `unavailable`), `relayMessage`, group-modifying or profile-modifying methods. Read receipts for monitored groups are the only allowed write. `tests/guard/` enforces this; never weaken it.
2. **No secrets in the repo.** API keys and passwords come from the macOS Keychain or environment variables. Never commit `.env`, session files, databases or real messages. Test fixtures use invented data only.
3. **No message content in logs.** Log ids, counts and timings only.
4. **Tests never touch real services.** WhatsApp, Anthropic, Telegram, SMTP and the clock are faked.
5. **Never skip, disable or loosen tests or coverage thresholds** to make CI pass. Fix the cause.
6. **Cost safety.** Every LLM call goes through the budget guard. Never add a call path that bypasses it.
7. **Dependencies:** prefer few, well-maintained packages; pin via lockfile; `pnpm audit` must pass at high level.

## Layout

- `src/core/` — pure logic, no I/O.
- `src/app/` — services wiring core, store and adapters.
- `src/store/` — SQLite storage.
- Coverage gate (≥ 85%) covers `core`, `app`, `store`, `mail`, `notify` and `wa/connection.ts`; `wa/baileys.ts` stays a thin untested adapter.
- `src/wa/` — Baileys wrapper (the only WhatsApp code).
- `src/llm/`, `src/mail/`, `src/notify/`, `src/web/`, `src/cli/` — adapters behind interfaces.
- `tests/` — cross-cutting tests (guards). Unit tests sit next to code as `*.test.ts`.
