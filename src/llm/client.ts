/**
 * Interface to the language model. The Anthropic implementation lives in `anthropic.ts`;
 * tests use fakes (CLAUDE.md guardrail 4). Never call a client directly: go through
 * `app/llm-runner.ts`, which enforces the budget (guardrail 6).
 */
import type { z } from "zod";
import type { PricedModel, Usage } from "../core/budget.js";

export interface LlmRequest<T> {
  model: PricedModel;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  effort: "low" | "medium" | "high";
}

export interface LlmResponse<T> {
  /** Parsed output, or null when the model's output did not match the schema. */
  data: T | null;
  usage: Usage;
  stopReason: string;
}

export interface LlmClient {
  countTokens(request: LlmRequest<unknown>): Promise<number>;
  complete<T>(request: LlmRequest<T>): Promise<LlmResponse<T>>;
}
