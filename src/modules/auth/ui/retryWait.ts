import type { TFunction } from "i18next";
import { ApiError } from "../api/authApi";

// How long the person waits after too many attempts (NC-4, ADR-0045
// amendment C): the server says it in each 429, and the message names it.

/** «30 segundos», «1 minuto», «3 minutos»… Under a minute in seconds,
 *  otherwise in whole minutes rounded up. */
export function waitText(t: TFunction, seconds: number): string {
  if (seconds < 60) return t("auth.wait.seconds", { count: Math.max(1, Math.ceil(seconds)) });
  return t("auth.wait.minutes", { count: Math.ceil(seconds / 60) });
}

/** The message key for a failed request under `prefix`, and its
 *  parameters: a 429 with a known wait uses `rate_limited_wait`. */
export function rateLimitedKey(
  t: TFunction,
  error: unknown,
  prefix: string,
): { key: string; wait: string } | null {
  if (!(error instanceof ApiError) || error.code !== "rate_limited" || !error.retryAfterSeconds) return null;
  return { key: `${prefix}.rate_limited_wait`, wait: waitText(t, error.retryAfterSeconds) };
}
