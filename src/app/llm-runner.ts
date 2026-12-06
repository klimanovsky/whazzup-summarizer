/**
 * The only way to call the model: checks the daily budget first and records the cost
 * after (SPEC §4.7, CLAUDE.md guardrail 6). Logs counts and costs, never content.
 */
import { checkBudget, costOf, worstCaseCost } from "../core/budget.js";
import type { Config } from "../core/config.js";
import { localParts } from "../core/time.js";
import type { LlmClient, LlmRequest } from "../llm/client.js";
import type { Store } from "../store/store.js";
import type { Logger } from "./ingest.js";

export type LlmFailure = "budget" | "refusal" | "invalid" | "error";
export type LlmOutcome<T> = { ok: true; data: T } | { ok: false; reason: LlmFailure };

export interface LlmRunner {
  run<T>(purpose: string, request: LlmRequest<T>): Promise<LlmOutcome<T>>;
}

export function createLlmRunner(deps: {
  client: LlmClient;
  store: Store;
  config(): Config;
  now(): number;
  log: Logger;
}): LlmRunner {
  return {
    async run(purpose, request) {
      const now = deps.now();
      const date = localParts(now, deps.config().timezone).date;
      let inputTokens: number;
      try {
        inputTokens = await deps.client.countTokens(request);
      } catch (error) {
        deps.log.warn("llm_error", { purpose, stage: "count", error: errorName(error) });
        return { ok: false, reason: "error" };
      }
      const worstCase = worstCaseCost(request.model, inputTokens, request.maxTokens);
      const spentToday = deps.store.spentOn(date);
      const budget = checkBudget({
        spentToday,
        dailyCap: deps.config().budget.daily_usd,
        worstCase,
      });
      if (!budget.allowed) {
        deps.log.warn("llm_budget_refused", { purpose, worstCase, spentToday });
        return { ok: false, reason: "budget" };
      }

      let response;
      try {
        response = await deps.client.complete(request);
      } catch (error) {
        deps.log.warn("llm_error", { purpose, stage: "complete", error: errorName(error) });
        return { ok: false, reason: "error" };
      }
      const usd = costOf(request.model, response.usage);
      deps.store.addSpend({ date, model: request.model, purpose, usd, at: now });
      deps.log.info("llm_call", {
        purpose,
        model: request.model,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        usd,
        stopReason: response.stopReason,
      });
      if (response.stopReason === "refusal") return { ok: false, reason: "refusal" };
      if (response.data === null) return { ok: false, reason: "invalid" };
      return { ok: true, data: response.data };
    },
  };
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.constructor.name : "unknown";
}
