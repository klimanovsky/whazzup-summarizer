/**
 * LLM cost accounting and the daily budget guard (SPEC §4.7). Pure.
 */

interface Price {
  input: number;
  output: number;
  cacheRead: number;
}

/** USD per million tokens (2026-11). Cache writes cost 1.25x input. */
const PRICES = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
} as const satisfies Record<string, Price>;

export type PricedModel = keyof typeof PRICES;
export const PRICED_MODELS = Object.keys(PRICES) as [PricedModel, ...PricedModel[]];

const CACHE_WRITE_MULTIPLIER = 1.25;
const PER_TOKEN = 1 / 1_000_000;

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function isPricedModel(model: string): model is PricedModel {
  return Object.hasOwn(PRICES, model);
}

function priceOf(model: string): Price {
  if (!isPricedModel(model)) throw new Error(`No price for model ${model}`);
  return PRICES[model];
}

export function costOf(model: string, usage: Usage): number {
  const p = priceOf(model);
  return (
    (usage.input_tokens * p.input +
      usage.output_tokens * p.output +
      (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * p.input * CACHE_WRITE_MULTIPLIER) *
    PER_TOKEN
  );
}

/** Upper bound for one call: every input token at full price plus the maximum output. */
export function worstCaseCost(model: string, inputTokens: number, maxTokens: number): number {
  const p = priceOf(model);
  return (inputTokens * p.input * CACHE_WRITE_MULTIPLIER + maxTokens * p.output) * PER_TOKEN;
}

export function checkBudget(input: { spentToday: number; dailyCap: number; worstCase: number }): {
  allowed: boolean;
  remaining: number;
} {
  const remaining = input.dailyCap - input.spentToday;
  return { allowed: input.worstCase <= remaining, remaining };
}
