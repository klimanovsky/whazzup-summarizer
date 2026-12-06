/**
 * Anthropic implementation of `LlmClient`. Thin adapter, not unit-tested (needs the real API).
 * The API key comes from the Keychain or ANTHROPIC_API_KEY, never from config files.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { LlmClient } from "./client.js";

export function createAnthropicClient(apiKey: string): LlmClient {
  const client = new Anthropic({ apiKey });
  return {
    async countTokens(request) {
      const result = await client.messages.countTokens({
        model: request.model,
        system: request.system,
        messages: [{ role: "user", content: request.user }],
        output_config: { format: zodOutputFormat(request.schema) },
      });
      return result.input_tokens;
    },
    async complete(request) {
      const response = await client.messages.parse({
        model: request.model,
        max_tokens: request.maxTokens,
        system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: request.user }],
        output_config: { effort: request.effort, format: zodOutputFormat(request.schema) },
      });
      return {
        data: response.parsed_output ?? null,
        usage: response.usage,
        stopReason: response.stop_reason ?? "unknown",
      };
    },
  };
}
