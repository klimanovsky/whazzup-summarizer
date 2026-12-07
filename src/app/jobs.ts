/**
 * The scheduled jobs: urgent check, digest and follow-up, plus notices (SPEC §4.4–§4.7).
 * Logs ids, counts and costs only (CLAUDE.md guardrail 3).
 */
import type { Config } from "../core/config.js";
import type { StoredRow } from "../core/messages.js";
import {
  digestPrompt,
  digestResultSchema,
  itemFingerprint,
  triagePrompt,
  triageResultSchema,
  type DigestResult,
} from "../core/prompts.js";
import type { Footer } from "../core/labels.js";
import {
  telegramDigest,
  telegramNotice,
  telegramUrgent,
  type OutgoingMessage,
} from "../core/telegram.js";
import { localParts } from "../core/time.js";
import { DeliveryError, type Notifier } from "../notify/telegram.js";
import type { Store } from "../store/store.js";
import type { Logger } from "./ingest.js";
import type { LlmFailure, LlmRunner } from "./llm-runner.js";

export interface Jobs {
  urgentCheck(): Promise<void>;
  digest(date: string, mode: "digest" | "followup"): Promise<void>;
  flushOutbox(): Promise<number>;
  notifyRelink(): Promise<void>;
  connectionRestored(): void;
}

export interface JobDeps {
  store: Store;
  llm: LlmRunner;
  notifier: Notifier;
  config(): Config;
  now(): number;
  log: Logger;
  selectedGroups(): string[];
  flushReceipts(): Promise<number>;
}

const DAY = 24 * 3600;
const CONTEXT_LIMIT = 100;
const ALERT_MEMORY = 3 * DAY;
const TRIAGE_MAX_TOKENS = 4_000;
const DIGEST_MAX_TOKENS = 8_000;

const STATE = {
  lastUrgentCheck: "last_urgent_check_at",
  coveredUntil: "digest_covered_until",
  budgetNotice: "budget_notice_date",
  relinkNotice: "relink_notice_sent",
  // Not "outbox": that key held emails in the format used before Telegram (ADR 0002).
  outbox: "telegram_outbox",
} as const;

export function createJobs(deps: JobDeps): Jobs {
  const { store, log } = deps;

  const localDate = (t: number) => localParts(t, deps.config().timezone).date;
  const stamp = (t: number) => {
    const { date, minutes } = localParts(t, deps.config().timezone);
    return `${date} ${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  };
  const groupNames = () => new Map(store.listGroups().map((g) => [g.jid, g.name]));

  function readOutbox(): OutgoingMessage[] {
    return JSON.parse(store.getState(STATE.outbox) ?? "[]") as OutgoingMessage[];
  }

  function writeOutbox(outbox: OutgoingMessage[]): void {
    store.setState(STATE.outbox, JSON.stringify(outbox));
  }

  /** What is left to send after a failure: only the undelivered parts when known. */
  const undelivered = (message: OutgoingMessage, error: unknown) =>
    error instanceof DeliveryError ? error.remaining : message;

  async function send(message: OutgoingMessage): Promise<void> {
    try {
      await deps.notifier.send(message);
      log.info("message_sent", { kind: message.kind, parts: message.parts.length });
    } catch (error) {
      const outbox = [...readOutbox(), undelivered(message, error)];
      writeOutbox(outbox);
      log.warn("message_queued", { kind: message.kind, pending: outbox.length });
    }
  }

  async function onFailure(reason: LlmFailure): Promise<void> {
    if (reason !== "budget") return;
    const today = localDate(deps.now());
    if (store.getState(STATE.budgetNotice) === today) return;
    store.setState(STATE.budgetNotice, today);
    await send(telegramNotice({ kind: "budget", language: deps.config().language, date: today }));
  }

  function footer(from: number, to: number, messages: number): Footer {
    return {
      from: stamp(from),
      to: stamp(to),
      messages,
      spentTodayUsd: store.spentOn(localDate(deps.now())),
    };
  }

  function inSelected(rows: StoredRow[]): StoredRow[] {
    const selected = new Set(deps.selectedGroups());
    return rows.filter((m) => selected.has(m.groupJid) && !m.deleted);
  }

  return {
    async urgentCheck() {
      const now = deps.now();
      const config = deps.config();
      store.setState(STATE.lastUrgentCheck, String(now));
      const fresh = store.untriagedMessages(deps.selectedGroups());
      if (fresh.length === 0) return;

      const freshIds = new Set(fresh.map((m) => `${m.groupJid}/${m.id}`));
      const context = inSelected(store.messagesBetween(now - DAY, now))
        .filter((m) => !freshIds.has(`${m.groupJid}/${m.id}`))
        .slice(-CONTEXT_LIMIT);
      const prompt = triagePrompt({
        language: config.language,
        timezone: config.timezone,
        now,
        newMessages: fresh,
        context,
        groupNames: groupNames(),
        alreadyAlerted: store.recentAlerts(now - ALERT_MEMORY),
      });
      const outcome = await deps.llm.run("urgent", {
        model: config.models.triage,
        ...prompt,
        schema: triageResultSchema,
        maxTokens: TRIAGE_MAX_TOKENS,
        effort: "low",
      });
      if (!outcome.ok) {
        await onFailure(outcome.reason);
        // A refusal would repeat on every retry; give up on these messages.
        if (outcome.reason === "refusal") store.markTriaged(fresh);
        return;
      }

      const seen = new Set<string>();
      const urgent = outcome.data.items.filter((item) => {
        if (item.urgency !== "urgent") return false;
        const fp = itemFingerprint(item);
        if (seen.has(fp) || store.alertSent(fp)) return false;
        seen.add(fp);
        return true;
      });
      if (urgent.length > 0) {
        await send(
          telegramUrgent({
            items: urgent,
            language: config.language,
            date: localDate(now),
            footer: footer(fresh[0]?.timestamp ?? now, now, fresh.length),
          }),
        );
        for (const item of urgent) store.recordAlert(itemFingerprint(item), item.title, now);
      }
      store.markTriaged(fresh);
      log.info("urgent_check", { messages: fresh.length, urgent: urgent.length });
    },

    async digest(date, mode) {
      const now = deps.now();
      const config = deps.config();
      const since = Number(store.getState(STATE.coveredUntil) ?? now - DAY);
      const messages = inSelected(store.messagesBetween(since, now));

      let result: DigestResult | null = null;
      const warnings: string[] = [];
      if (messages.length > 0) {
        const outcome = await deps.llm.run(mode, {
          model: config.models.digest,
          ...digestPrompt({
            language: config.language,
            timezone: config.timezone,
            now,
            since,
            mode,
            messages,
            groupNames: groupNames(),
          }),
          schema: digestResultSchema,
          maxTokens: DIGEST_MAX_TOKENS,
          effort: "medium",
        });
        if (outcome.ok) result = outcome.data;
        else {
          await onFailure(outcome.reason);
          warnings.push(
            `Could not summarize ${messages.length} message(s) (${outcome.reason}). They are still in WhatsApp.`,
          );
        }
      }

      const nothingToSay =
        mode === "followup" &&
        (messages.length === 0 || (result !== null && result.nothing_important));
      if (!nothingToSay) {
        await send(
          telegramDigest({
            result,
            mode,
            language: config.language,
            date,
            footer: footer(since, now, messages.length),
            warnings,
          }),
        );
      }
      store.setState(STATE.coveredUntil, String(now + 1));
      store.recordRun(mode, date, now);
      if (mode === "digest" && config.mark_as_read === "after_digest") await deps.flushReceipts();
      log.info("digest_done", { mode, messages: messages.length, sent: !nothingToSay });
    },

    async flushOutbox() {
      const pending = readOutbox();
      let delivered = 0;
      for (const message of pending) {
        try {
          await deps.notifier.send(message);
          delivered++;
        } catch (error) {
          writeOutbox([undelivered(message, error), ...pending.slice(delivered + 1)]);
          return delivered;
        }
      }
      if (delivered > 0) writeOutbox([]);
      return delivered;
    },

    async notifyRelink() {
      if (store.getState(STATE.relinkNotice) === "1") return;
      store.setState(STATE.relinkNotice, "1");
      const config = deps.config();
      await send(
        telegramNotice({ kind: "relink", language: config.language, date: localDate(deps.now()) }),
      );
    },

    connectionRestored() {
      store.setState(STATE.relinkNotice, "0");
    },
  };
}
