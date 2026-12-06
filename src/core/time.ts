/**
 * Local-time helpers for a configured IANA timezone (SPEC §4.2). Pure.
 */

export interface LocalParts {
  /** YYYY-MM-DD in the timezone. */
  date: string;
  /** Minutes since local midnight. */
  minutes: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(tz, f);
  }
  return f;
}

interface DateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function parts(epochSeconds: number, tz: string): DateTimeParts {
  const out: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(new Date(epochSeconds * 1000))) {
    out[p.type] = Number(p.value);
  }
  // The formatter is configured to always produce all six fields.
  return out as unknown as DateTimeParts;
}

/** Splits "2026-12-06" or "21:00" into numbers (inputs are validated by the config schema). */
function numbers(value: string, separator: string): [number, number, number] {
  const [a = 0, b = 0, c = 0] = value.split(separator).map(Number);
  return [a, b, c];
}

const pad = (n: number) => String(n).padStart(2, "0");

export function localParts(epochSeconds: number, tz: string): LocalParts {
  const p = parts(epochSeconds, tz);
  return {
    date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    minutes: p.hour * 60 + p.minute,
  };
}

/** Offset of the timezone from UTC at the given instant, in seconds. */
function offsetAt(epochSeconds: number, tz: string): number {
  const p = parts(epochSeconds, tz);
  const asUtc =
    Date.UTC(
      p.year ?? 0,
      (p.month ?? 1) - 1,
      p.day ?? 1,
      p.hour ?? 0,
      p.minute ?? 0,
      p.second ?? 0,
    ) / 1000;
  return asUtc - epochSeconds;
}

/** Epoch seconds of a local wall-clock time ("HH:MM") on a local date in the timezone. */
export function zonedToEpoch(date: string, time: string, tz: string): number {
  const [y, m, d] = numbers(date, "-");
  const [hh, mm] = numbers(time, ":");
  const wall = Date.UTC(y, m - 1, d, hh, mm) / 1000;
  // Two passes settle the offset around daylight-saving transitions.
  const first = wall - offsetAt(wall, tz);
  return wall - offsetAt(first, tz);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = numbers(date, "-");
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function timeToMinutes(time: string): number {
  const [hh, mm] = numbers(time, ":");
  return hh * 60 + mm;
}
