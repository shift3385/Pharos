import { tmpdir } from "node:os";
import { join } from "node:path";
import dotenv from "dotenv";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { createPool } from "../src/db/pool";
import { runMigrations } from "../src/db/migrate";
import { buildApp } from "../src/app";
import type { Env } from "../src/config/env";

dotenv.config({ path: "../.env" });
dotenv.config();

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://postgres:postgres@localhost:5433/pharos_test_db";

export const testEnv: Env = {
  NODE_ENV: "test",
  HOST: "0.0.0.0",
  PORT: 0,
  DATABASE_URL: TEST_DATABASE_URL,
  JWT_ACCESS_SECRET: "test-secret-at-least-16-characters",
  ACCESS_TOKEN_TTL: "15m",
  REFRESH_TOKEN_TTL_DAYS: 30,
  CORS_ORIGIN: "*",
  TRUST_PROXY: false,
  // Far above what one test file sends, so only the limit tests hit it.
  LOGIN_RATE_LIMIT_MAX: 1000,
  LOGIN_RATE_LIMIT_WINDOW: 60_000,
  // The progressive wait is tested in auth.backoff.test.ts only.
  AUTH_BACKOFF: false,
  BODY_LIMIT_BYTES: 1_048_576,
  SYNC_BODY_LIMIT_BYTES: 8_388_608,
  SYNC_TOMBSTONE_DAYS: 30,
  AI_VAULT_KEY: undefined,
  AI_CHAT_RATE_LIMIT_MAX: 1000,
  API_RATE_LIMIT_MAX: 1000,
  API_RATE_LIMIT_WINDOW: 60_000,
  API_UPLOAD_LIMIT_BYTES: 1_048_576,
  API_UPLOAD_MAX_BYTES: 4_194_304,
  API_PARSE_TIMEOUT_MS: 10_000,
  API_UPLOAD_RATE_LIMIT_MAX: 1000,
  API_UPLOAD_RATE_LIMIT_WINDOW: 60_000,
  AI_CHAT_RATE_LIMIT_WINDOW: 60_000,
  AI_VAULT_RATE_LIMIT_MAX: 1000,
  AI_VAULT_RATE_LIMIT_WINDOW: 60_000,
  AI_CHAT_BODY_LIMIT_BYTES: 20_971_520,
  SMTP_HOST: undefined,
  SMTP_PORT: 587,
  SMTP_SECURE: false,
  SMTP_USER: undefined,
  SMTP_PASS: undefined,
  SMTP_FROM: undefined,
  APP_PUBLIC_URL: undefined,
  RESET_TOKEN_TTL: 1_800_000,
  ADMIN_RESET_TTL: 86_400_000,
  PHAROS_ADMINS: [],
  // 32 bytes of test key; the dispatcher runs only when a test calls it.
  WEBHOOK_SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"),
  WEBHOOK_ALLOW_PRIVATE: false,
  WEBHOOK_ALLOW_HOSTS: [],
  WEBHOOK_DISPATCH_INTERVAL_MS: 0,
  TOKEN_NOTICE_INTERVAL_MS: 0,
  // A folder per test run, removed by the OS temp cleanup.
  BLOB_DIR: join(tmpdir(), `pharos-blobs-${process.pid}`),
  BLOB_MAX_BYTES: 1_048_576,
};

export async function setupTestApp(
  overrides: Partial<Env> = {},
  deps: Partial<Omit<Parameters<typeof buildApp>[0], "pool" | "env">> = {},
): Promise<{
  app: FastifyInstance;
  pool: Pool;
}> {
  const pool = createPool(TEST_DATABASE_URL);
  await runMigrations(pool);
  const app = buildApp({ pool, env: { ...testEnv, ...overrides }, ...deps });
  await app.ready();
  return { app, pool };
}

export async function truncateAll(pool: Pool): Promise<void> {
  await pool.query("TRUNCATE refresh_tokens, users, auth_throttle RESTART IDENTITY CASCADE");
}
