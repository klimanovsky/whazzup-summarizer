/**
 * Which jobs are due now (SPEC §4.2). Pure: the caller records runs.
 */
import type { Config } from "./config.js";
import { addDays, localParts, timeToMinutes, zonedToEpoch } from "./time.js";

export type Job =
  { job: "digest"; date: string } | { job: "followup"; date: string } | { job: "urgent" };

/** When a dated job last ran (epoch seconds), or null if it never ran. */
export type RunLookup = (job: "digest" | "followup", date: string) => number | null;

export interface ScheduleInput {
  /** Epoch seconds. */
  now: number;
  config: Config;
  /** When the service first started; earlier occurrences are never due. */
  firstStartedAt: number;
  lastRun: RunLookup;
  lastUrgentCheckAt: number | null;
}

/** The local date of the latest occurrence of `time` at or before `now`, and its epoch. */
function latestOccurrence(now: number, time: string, tz: string): { date: string; at: number } {
  const today = localParts(now, tz).date;
  const todayAt = zonedToEpoch(today, time, tz);
  if (todayAt <= now) return { date: today, at: todayAt };
  const yesterday = addDays(today, -1);
  return { date: yesterday, at: zonedToEpoch(yesterday, time, tz) };
}

export function dueJobs(input: ScheduleInput): Job[] {
  const { now, config, firstStartedAt, lastRun, lastUrgentCheckAt } = input;
  const tz = config.timezone;
  const due: Job[] = [];

  const digest = latestOccurrence(now, config.digest_time, tz);
  if (digest.at >= firstStartedAt && lastRun("digest", digest.date) === null) {
    due.push({ job: "digest", date: digest.date });
  }

  if (config.followup_time !== "off") {
    const followup = latestOccurrence(now, config.followup_time, tz);
    const digestRanAt = lastRun("digest", followup.date);
    if (
      followup.at >= firstStartedAt &&
      digestRanAt !== null &&
      digestRanAt < followup.at &&
      lastRun("followup", followup.date) === null
    ) {
      due.push({ job: "followup", date: followup.date });
    }
  }

  const minutes = localParts(now, tz).minutes;
  const inWindow =
    minutes >= timeToMinutes(config.urgent_window.start) &&
    minutes < timeToMinutes(config.urgent_window.end);
  const intervalPassed =
    lastUrgentCheckAt === null ||
    now - lastUrgentCheckAt >= config.urgent_check_interval_minutes * 60;
  if (inWindow && intervalPassed) due.push({ job: "urgent" });

  return due;
}
