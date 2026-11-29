import type { Pool } from "pg";
import { createHash } from "node:crypto";
import { AuthErrors } from "./errors.js";

// Progressive wait after consecutive failures (NC-4, ADR-0045 amendment C;
// NIST SP 800-63B §5.2.2, OWASP Authentication Cheat Sheet). Each flow
// counts failures per account (by the hash of the normalized email, known or
// not, so the answer never tells which accounts exist) and per client IP.
// After 3 failures a key waits 30 s, after 6 one minute, after 9 three, after
// 12 five, and from 15 on fifteen minutes (the cap). A success clears the
// keys; a day without failures starts the count again. Never a permanent
// lock: the longest wait is 15 minutes.
// This sits behind the per-IP request limit of @fastify/rate-limit (BASE-06).

export type ThrottleScope = "login" | "recover" | "reset";

/** [failures, seconds to wait] from the most failures down. */
export const BACKOFF_STEPS: readonly (readonly [number, number])[] = [
  [15, 900],
  [12, 300],
  [9, 180],
  [6, 60],
  [3, 30],
];
/** The longest wait. */
export const BACKOFF_CAP_SECONDS = 900;
/** A key without failures for this long starts again from zero. */
export const BACKOFF_RESET_SECONDS = 86_400;

/** Seconds a key waits after its `failures`-th consecutive failure. */
export function backoffSeconds(failures: number): number {
  for (const [at, seconds] of BACKOFF_STEPS) if (failures >= at) return seconds;
  return 0;
}

export const accountKey = (email: string) =>
  `acct:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`;
export const ipKey = (ip: string) => `ip:${ip}`;

export interface Throttle {
  /** Throws 429 `rate_limited` with `retryAfterSeconds` while any key waits. */
  check(scope: ThrottleScope, keys: string[]): Promise<void>;
  /** Counts one failure for each key. */
  fail(scope: ThrottleScope, keys: string[]): Promise<void>;
  /** A success: the keys start from zero. */
  clear(scope: ThrottleScope, keys: string[]): Promise<void>;
}

/** The SQL of the wait in seconds for a `failures` column. */
const WAIT_SQL = `CASE ${BACKOFF_STEPS.map(([at, s]) => `WHEN failures >= ${at} THEN ${s}`).join(" ")} ELSE 0 END`;

export function createThrottle(pool: Pool, enabled = true): Throttle {
  if (!enabled) {
    const none = () => Promise.resolve();
    return { check: none, fail: none, clear: none };
  }
  return {
    async check(scope, keys) {
      const { rows } = await pool.query<{ left: number | null }>(
        `SELECT max(ceil(extract(epoch FROM last_failure_at + make_interval(secs => ${WAIT_SQL}) - now())))::int AS left
           FROM auth_throttle WHERE scope = $1 AND key = ANY($2::text[])`,
        [scope, keys],
      );
      const left = rows[0]?.left ?? 0;
      if (left > 0) throw AuthErrors.tooManyAttempts(left);
    },

    async fail(scope, keys) {
      await pool.query(
        `INSERT INTO auth_throttle (scope, key, failures, last_failure_at)
         SELECT $1, k, 1, now() FROM unnest($2::text[]) AS k
         ON CONFLICT (scope, key) DO UPDATE SET
           failures = CASE WHEN auth_throttle.last_failure_at < now() - make_interval(secs => $3)
                           THEN 1 ELSE auth_throttle.failures + 1 END,
           last_failure_at = now()`,
        [scope, keys, BACKOFF_RESET_SECONDS],
      );
    },

    async clear(scope, keys) {
      await pool.query(`DELETE FROM auth_throttle WHERE scope = $1 AND key = ANY($2::text[])`, [scope, keys]);
    },
  };
}
