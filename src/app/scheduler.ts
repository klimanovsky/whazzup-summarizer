/**
 * Runs due jobs (SPEC §4.2). Call `tick()` every minute and after waking or reconnecting.
 */
import type { Config } from "../core/config.js";
import { dueJobs } from "../core/schedule.js";
import type { Store } from "../store/store.js";
import type { Logger } from "./ingest.js";
import type { Jobs } from "./jobs.js";

export interface Scheduler {
  tick(): Promise<void>;
}

export function createScheduler(deps: {
  store: Store;
  config(): Config;
  now(): number;
  jobs: Jobs;
  log: Logger;
}): Scheduler {
  let running = false;

  async function guarded(job: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      deps.log.warn("job_failed", {
        job,
        error: error instanceof Error ? error.constructor.name : "unknown",
      });
    }
  }

  return {
    async tick() {
      if (running) return;
      running = true;
      try {
        const { store } = deps;
        const now = deps.now();
        if (store.getState("first_started_at") === null) {
          store.setState("first_started_at", String(now));
        }
        await guarded("outbox", () => deps.jobs.flushOutbox());
        const lastUrgent = store.getState("last_urgent_check_at");
        const due = dueJobs({
          now,
          config: deps.config(),
          firstStartedAt: Number(store.getState("first_started_at")),
          lastRun: (job, date) => store.lastRun(job, date),
          lastUrgentCheckAt: lastUrgent === null ? null : Number(lastUrgent),
        });
        for (const job of due) {
          if (job.job === "urgent") await guarded("urgent", () => deps.jobs.urgentCheck());
          else await guarded(job.job, () => deps.jobs.digest(job.date, job.job));
        }
      } finally {
        running = false;
      }
    },
  };
}
