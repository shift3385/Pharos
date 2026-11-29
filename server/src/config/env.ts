import { z } from "zod";
import dotenv from "dotenv";
import { isExplicitOrigin, parseOrigins } from "./origins.js";

// Load .env from the server dir and the repo root (compose/root .env).
dotenv.config();
dotenv.config({ path: "../.env" });

/** Secrets shipped in this repository (.env.example, docker-compose.yml,
 *  tests). Anyone can read them, so production refuses them (BASE-06). */
export const KNOWN_DEFAULT_SECRETS = [
  "dev-insecure-secret-change-me-please-min32",
  "test-secret-at-least-16-characters",
];
const PLACEHOLDER_SECRET = /change-?me|insecure/i;
export const MIN_PRODUCTION_SECRET_LENGTH = 32;

const DURATION_UNITS_MS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  second: 1_000,
  seconds: 1_000,
  m: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
};

/** Parses "60000", "30 s", "1 minute", "2 hours"… to milliseconds (a bare
 *  number is milliseconds); anything else is invalid. */
export function parseDurationMs(value: string): number | null {
  const m = /^(\d+)\s*([a-z]*)$/i.exec(value.trim());
  if (!m) return null;
  const unit = m[2].toLowerCase() || "ms";
  const factor = DURATION_UNITS_MS[unit];
  const ms = Number(m[1]) * (factor ?? NaN);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

const duration = z.string().transform((value, ctx) => {
  const ms = parseDurationMs(value);
  if (ms === null) {
    ctx.addIssue({
      code: "custom",
      message: `"${value}" is not a duration (e.g. "60000", "30 seconds", "1 minute")`,
    });
    return z.NEVER;
  }
  return ms;
});

const LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"];

/** `AI_VAULT_KEY` (IA-12, ADR-0034): 32 random bytes in base64, the key that
 *  encrypts the AI keys kept for the web. Absent or empty = the feature is off;
 *  anything else that is not 32 bytes stops the server (the message never
 *  repeats the value). */
const vaultKey = z
  .string()
  .optional()
  .transform((value, ctx) => {
    const trimmed = value?.trim() ?? "";
    if (!trimmed) return undefined;
    const bytes = /^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) ? Buffer.from(trimmed, "base64") : null;
    if (!bytes || bytes.length !== 32) {
      ctx.addIssue({
        code: "custom",
        message: "must be 32 random bytes in base64 (e.g. `openssl rand -base64 32`)",
      });
      return z.NEVER;
    }
    return trimmed;
  });

const flag = z
  .enum(["true", "false", "1", "0"])
  .default("false")
  .transform((v) => v === "true" || v === "1");

/** An optional value where an empty string (`SMTP_HOST=` in a .env) means
 *  "not set". */
const optionalText = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

/** Why APP_PUBLIC_URL cannot carry reset links, or null when it can: it must
 *  be an absolute https URL (http only on this machine), since the link holds
 *  a secret and the server refuses plain http outside localhost. */
export function publicUrlProblem(value: string | undefined): string | null {
  if (!value)
    return "is required when SMTP_HOST is set (the web address the reset link opens)";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `"${value}" is not an absolute URL`;
  }
  const loopback = LOOPBACK_HOSTS.includes(
    url.hostname.replace(/^\[|\]$/g, ""),
  );
  if (url.protocol === "https:" || (url.protocol === "http:" && loopback))
    return null;
  return `"${value}" must use https (http only for localhost)`;
}

const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    HOST: z.string().default("0.0.0.0"),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    JWT_ACCESS_SECRET: z
      .string()
      .min(16, "JWT_ACCESS_SECRET must be at least 16 characters"),
    ACCESS_TOKEN_TTL: z.string().default("15m"),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    CORS_ORIGIN: z.string().default("*"),
    // Behind a reverse proxy, take the client IP from X-Forwarded-For so the
    // login limit counts per client and not per proxy.
    TRUST_PROXY: flag,
    // Attempts per client IP on /auth/login and /auth/register per window.
    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    LOGIN_RATE_LIMIT_WINDOW: duration.prefault("1 minute"),
    // The progressive wait after consecutive failed sign-ins, recovery codes
    // and reset links, per account and per IP (NC-4, ADR-0045 amendment C).
    // On by default; only the test suite turns it off outside its own tests.
    AUTH_BACKOFF: z
      .enum(["true", "false", "1", "0"])
      .default("true")
      .transform((v) => v === "true" || v === "1"),
    // Request body limits: everything except sync, and /sync/* (push batches:
    // the server accepts up to 500 deltas; the desktop client sends at most
    // 200 deltas / 512 KiB per push). Larger bodies get 413 payload_too_large.
    BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(1_048_576),
    SYNC_BODY_LIMIT_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(8_388_608),
    // Days a sync tombstone keeps the content of what was deleted (SYNC-06).
    // After that its payload is cleared; the tombstone itself stays, so a
    // purged record never comes back on a pull. 0 = never clear.
    SYNC_TOMBSTONE_DAYS: z.coerce.number().int().min(0).default(30),
    // IA-12 (ADR-0034): the web uses the AI key the desktop uploaded. Without
    // AI_VAULT_KEY the routes answer `ai_vault_disabled` and nothing is stored.
    AI_VAULT_KEY: vaultKey,
    // Per account: AI requests from the web, and uploads/removals of the key.
    AI_CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
    // INT-02 (ADR-0052): requests to /api/v1 per API token (or, without a
    // well-formed token, per IP).
    API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    API_RATE_LIMIT_WINDOW: duration.prefault("1 minute"),
    // INT-02 A2: report uploads. The body as received (gzip compressed), the
    // report once decompressed, the time to read it, and uploads per token.
    API_UPLOAD_LIMIT_BYTES: z.coerce.number().int().positive().default(26_214_400),
    API_UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(104_857_600),
    API_PARSE_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
    API_UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    API_UPLOAD_RATE_LIMIT_WINDOW: duration.prefault("1 minute"),
    AI_CHAT_RATE_LIMIT_WINDOW: duration.prefault("1 minute"),
    AI_VAULT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    AI_VAULT_RATE_LIMIT_WINDOW: duration.prefault("1 hour"),
    // An AI request may carry images or a PDF (IA-18): up to 16 MB of base64.
    AI_CHAT_BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(20_971_520),
    // Password reset by email (SEC-09, ADR-0045). Optional and off by
    // default: without SMTP_HOST the server sends no email, and accounts are
    // recovered with their recovery codes (SEC-08). With SMTP_HOST, SMTP_FROM
    // and APP_PUBLIC_URL are required; the link is built from APP_PUBLIC_URL
    // (the web build's address), never from the request.
    SMTP_HOST: optionalText,
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    // true: TLS from the first byte (port 465); false: STARTTLS when offered.
    SMTP_SECURE: flag,
    SMTP_USER: optionalText,
    SMTP_PASS: optionalText,
    SMTP_FROM: optionalText,
    APP_PUBLIC_URL: optionalText,
    RESET_TOKEN_TTL: duration.prefault("30 minutes"),
    // How long a reset link made by a server administrator works (SEC-09,
    // ADR-0045): it is handed over by hand, so it lasts longer; still once.
    ADMIN_RESET_TTL: duration.prefault("24 hours"),
    // Emails of accounts that are server administrators (SEC-11), comma
    // separated: named at start-up and when they sign up, never removed. The
    // way to recover the role if every administrator is lost.
    // INT-03 (ADR-0052 §4): the key that encrypts the webhooks' signing
    // secrets (32 random bytes in base64; empty = webhooks are off), whether
    // they may reach private addresses (a LAN Jenkins), host names allowed
    // whatever they resolve to, and how often the outbox is sent (0 = never:
    // tests send it by hand).
    WEBHOOK_SECRETS_KEY: vaultKey,
    WEBHOOK_ALLOW_PRIVATE: flag,
    WEBHOOK_ALLOW_HOSTS: z
      .string()
      .optional()
      .transform((v) =>
        (v ?? "")
          .split(",")
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      ),
    WEBHOOK_DISPATCH_INTERVAL_MS: z.coerce.number().int().nonnegative().default(2000),
    // INT-02 A4: how often API-token notices are looked for (0 = never).
    TOKEN_NOTICE_INTERVAL_MS: z.coerce.number().int().nonnegative().default(3_600_000),
    PHAROS_ADMINS: z
      .string()
      .optional()
      .transform((v) =>
        (v ?? "")
          .split(",")
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      ),
    // Attachment and template contents (SYNC-04b, ADR-0042 §7): files on
    // disk, one per sha256, under this folder. Encryption at rest is the
    // volume's (ADR-0014 decision 2). Relative paths are from the server's
    // working directory.
    BLOB_DIR: z.string().default("data/blobs"),
    // Largest content one upload takes (ADR-0014 decision 1: 200 MB).
    BLOB_MAX_BYTES: z.coerce.number().int().positive().default(209_715_200),
  })
  .superRefine((env, ctx) => {
    if (env.SMTP_HOST) {
      if (!env.SMTP_FROM) {
        ctx.addIssue({
          code: "custom",
          path: ["SMTP_FROM"],
          message: "is required when SMTP_HOST is set",
        });
      }
      const problem = publicUrlProblem(env.APP_PUBLIC_URL);
      if (problem)
        ctx.addIssue({
          code: "custom",
          path: ["APP_PUBLIC_URL"],
          message: problem,
        });
    }
    if (env.NODE_ENV !== "production") return;
    const secret = env.JWT_ACCESS_SECRET;
    if (
      KNOWN_DEFAULT_SECRETS.includes(secret) ||
      PLACEHOLDER_SECRET.test(secret)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_ACCESS_SECRET"],
        message:
          "is a default/placeholder value; set a long random secret in production",
      });
    } else if (secret.length < MIN_PRODUCTION_SECRET_LENGTH) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_ACCESS_SECRET"],
        message: `must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production`,
      });
    }
    const origins = parseOrigins(env.CORS_ORIGIN);
    if (origins.length === 0 || origins.includes("*")) {
      ctx.addIssue({
        code: "custom",
        path: ["CORS_ORIGIN"],
        message:
          'must list the allowed origins explicitly in production (not "*"), e.g. "https://pharos.example.com,http://tauri.localhost"',
      });
    } else {
      for (const origin of origins.filter((o) => !isExplicitOrigin(o))) {
        ctx.addIssue({
          code: "custom",
          path: ["CORS_ORIGIN"],
          message: `"${origin}" is not an origin (scheme://host[:port], no path)`,
        });
      }
    }
  });

export type Env = z.infer<typeof schema>;

/** Start-up warnings for a configuration that is valid but risky: outside
 *  production none of the production checks run, so an API reachable from
 *  other machines should say so (NODE_ENV defaults to "development"). */
export function startupWarnings(env: Env): string[] {
  if (env.NODE_ENV === "production" || LOOPBACK_HOSTS.includes(env.HOST)) {
    return [];
  }
  return [
    `NODE_ENV=${env.NODE_ENV} with HOST=${env.HOST}: the API is reachable from other machines but the production checks (JWT secret, CORS) are off. Set NODE_ENV=production for any shared deployment.`,
  ];
}

export function loadEnv(overrides: Partial<NodeJS.ProcessEnv> = {}): Env {
  const parsed = schema.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const env = loadEnv();
