/**
 * Service settings (SPEC §3). Pure validation, no I/O.
 */
import { z } from "zod";
import { PRICED_MODELS } from "./budget.js";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const time = z.string().regex(TIME, "Expected a time in HH:MM (24-hour) format");

/** Hard ceiling so a typo cannot authorize large spend. */
export const MAX_DAILY_BUDGET_USD = 5;

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const configSchema = z
  .strictObject({
    groups: z.array(z.string().min(1)).default([]),
    language: z.string().min(2).default("ru"),
    timezone: z.string().refine(isValidTimeZone, "Unknown IANA timezone").default("Asia/Jerusalem"),
    digest_time: time.default("21:00"),
    followup_time: z.union([time, z.literal("off")]).default("23:00"),
    urgent_check_interval_minutes: z.number().int().min(15).max(1440).default(60),
    urgent_window: z
      .strictObject({ start: time, end: time })
      .refine((w) => w.start < w.end, "Window end must be after its start")
      .default({ start: "07:00", end: "23:00" }),
    mark_as_read: z.enum(["after_capture", "after_digest", "never"]).default("after_capture"),
    email: z.strictObject({ to: z.email().optional() }).default({}),
    models: z
      .strictObject({ triage: z.enum(PRICED_MODELS), digest: z.enum(PRICED_MODELS) })
      .default({ triage: "claude-haiku-5-5", digest: "claude-sonnet-5-5" }),
    budget: z
      .strictObject({ daily_usd: z.number().positive().max(MAX_DAILY_BUDGET_USD) })
      .default({ daily_usd: 0.5 }),
  })
  .superRefine((c, ctx) => {
    if (c.followup_time !== "off" && c.followup_time <= c.digest_time) {
      ctx.addIssue({
        code: "custom",
        path: ["followup_time"],
        message: "Follow-up must be later than the digest on the same day",
      });
    }
  });

export type Config = z.infer<typeof configSchema>;

export interface ConfigError {
  /** Dotted path of the offending setting; empty for the whole document. */
  path: string;
  message: string;
}

export type ConfigResult = { ok: true; config: Config } | { ok: false; errors: ConfigError[] };

export function parseConfig(input: unknown): ConfigResult {
  const result = configSchema.safeParse(input);
  if (result.success) return { ok: true, config: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  };
}
