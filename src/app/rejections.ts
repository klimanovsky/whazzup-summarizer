/**
 * Last-resort handler for promise rejections no code caught (SPEC §4.1, Connection).
 *
 * Baileys runs some WhatsApp requests in the background without catching their errors; when the
 * connection drops while one is in flight, it rejects with the bare WebSocket close code (e.g.
 * 1006). Node would crash the service on that. Instead it is logged and the service keeps
 * running: Baileys reconnects by itself. Only the error's type and code are logged, never its
 * message, which could contain message content (CLAUDE.md guardrail 3).
 */
import type { LogFields, Logger } from "./ingest.js";

export function describeRejection(reason: unknown): LogFields {
  if (reason instanceof Error) {
    const code = (reason as { output?: { statusCode?: unknown } }).output?.statusCode;
    return typeof code === "number"
      ? { error: reason.constructor.name, code }
      : { error: reason.constructor.name };
  }
  if (typeof reason === "number") return { error: "number", code: reason };
  return { error: reason === null ? "null" : typeof reason };
}

interface ProcessLike {
  on(event: "unhandledRejection", listener: (reason: unknown) => void): unknown;
}

export function installRejectionGuard(proc: ProcessLike, log: Logger): void {
  proc.on("unhandledRejection", (reason) => {
    log.warn("unhandled_rejection", describeRejection(reason));
  });
}
