import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { backoffSeconds } from "../src/modules/auth/throttle";
import { setupTestApp, truncateAll } from "./helpers";

// The progressive wait after consecutive failures (NC-4, ADR-0045 amendment
// C): per account and per client IP, reset by a success, capped at 15
// minutes, never a permanent lock.

let app: FastifyInstance;
let pool: Pool;

beforeAll(async () => {
  ({ app, pool } = await setupTestApp({ AUTH_BACKOFF: true }));
});
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await truncateAll(pool);
});

const PASSWORD = "supersecret1";
const NEW_PASSWORD = "a-much-longer-passphrase";

async function register(email = "qa@pharos.dev") {
  const res = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { email, password: PASSWORD, displayName: "QA", firstName: "Ana", lastName: "Pérez" },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { recoveryCodes: string[] };
}

const login = (password: string, email = "qa@pharos.dev", ip = "10.0.0.1") =>
  app.inject({ method: "POST", url: "/auth/login", payload: { email, password }, remoteAddress: ip });

const recover = (code: string, newPassword = NEW_PASSWORD, email = "qa@pharos.dev", ip = "10.0.0.1") =>
  app.inject({ method: "POST", url: "/auth/recover", payload: { email, code, newPassword }, remoteAddress: ip });

/** Moves every counter `seconds` into the past, as if that time went by. */
const elapse = (seconds: number) =>
  pool.query(`UPDATE auth_throttle SET last_failure_at = last_failure_at - make_interval(secs => $1)`, [seconds]);

/** `n` wrong passwords; each one must be answered (no wait yet in between). */
async function failLogins(n: number, email?: string, ip?: string) {
  for (let i = 0; i < n; i++) {
    const res = await login("wrong-password", email, ip);
    expect(res.json().code).toBe("invalid_credentials");
  }
}

describe("backoff steps", () => {
  it("waits 30 s, 1, 3 and 5 minutes, then 15 minutes at most", () => {
    expect([1, 2].map(backoffSeconds)).toEqual([0, 0]);
    expect([3, 5].map(backoffSeconds)).toEqual([30, 30]);
    expect([6, 8].map(backoffSeconds)).toEqual([60, 60]);
    expect([9, 11].map(backoffSeconds)).toEqual([180, 180]);
    expect([12, 14].map(backoffSeconds)).toEqual([300, 300]);
    expect([15, 40, 1000].map(backoffSeconds)).toEqual([900, 900, 900]);
  });
});

describe("login", () => {
  it("waits 30 s after the third wrong password and says how long is left", async () => {
    await register();
    await failLogins(3);
    const limited = await login(PASSWORD);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe("rate_limited");
    const left = limited.json().retryAfterSeconds as number;
    expect(left).toBeGreaterThan(25);
    expect(left).toBeLessThanOrEqual(30);
    expect(Number(limited.headers["retry-after"])).toBe(left);

    // Once the wait is over, the right password signs in and resets the count.
    await elapse(31);
    expect((await login(PASSWORD)).statusCode).toBe(200);
    await failLogins(2);
    expect((await login("wrong-password")).json().code).toBe("invalid_credentials");
  });

  it("grows the wait with each step and stops at 15 minutes", async () => {
    await register();
    const expected: [number, number][] = [
      [3, 30],
      [6, 60],
      [9, 180],
      [12, 300],
      [15, 900],
      [18, 900],
    ];
    let failures = 0;
    for (const [at, wait] of expected) {
      for (; failures < at; failures++) {
        await elapse(901);
        expect((await login("wrong-password")).json().code).toBe("invalid_credentials");
      }
      const res = await login(PASSWORD);
      expect(res.statusCode).toBe(429);
      expect(res.json().retryAfterSeconds).toBeGreaterThan(wait - 5);
      expect(res.json().retryAfterSeconds).toBeLessThanOrEqual(wait);
    }
    // Never a permanent lock: after the 15 minutes, the right password works.
    await elapse(901);
    expect((await login(PASSWORD)).statusCode).toBe(200);
  });

  it("counts an unknown email like a known one, without telling them apart", async () => {
    await register();
    await failLogins(3, "nobody@pharos.dev", "10.0.0.7");
    await failLogins(3, "qa@pharos.dev", "10.0.0.8");
    const unknown = await login("x-password", "nobody@pharos.dev", "10.0.0.9");
    const known = await login("x-password", "qa@pharos.dev", "10.0.0.9");
    expect(unknown.statusCode).toBe(429);
    expect(known.statusCode).toBe(429);
    expect(Object.keys(unknown.json()).sort()).toEqual(Object.keys(known.json()).sort());
  });

  it("waits per account from any IP, and per IP for any account", async () => {
    await register();
    await register("other@pharos.dev");
    // One account, three IPs.
    await failLogins(1, "qa@pharos.dev", "10.0.1.1");
    await failLogins(1, "qa@pharos.dev", "10.0.1.2");
    await failLogins(1, "qa@pharos.dev", "10.0.1.3");
    expect((await login(PASSWORD, "qa@pharos.dev", "10.0.1.4")).statusCode).toBe(429);
    // The other account from a fresh IP is not held up.
    expect((await login(PASSWORD, "other@pharos.dev", "10.0.1.5")).statusCode).toBe(200);

    // One IP, three accounts.
    await failLogins(1, "a@pharos.dev", "10.0.2.1");
    await failLogins(1, "b@pharos.dev", "10.0.2.1");
    await failLogins(1, "c@pharos.dev", "10.0.2.1");
    expect((await login(PASSWORD, "other@pharos.dev", "10.0.2.1")).statusCode).toBe(429);
  });

  it("reads the email the way the server does (case and spaces)", async () => {
    await register();
    await failLogins(1, "QA@pharos.dev");
    await failLogins(1, "qa@PHAROS.dev");
    await failLogins(1, "qa@pharos.dev");
    expect((await login(PASSWORD, "Qa@Pharos.Dev", "10.0.3.3")).statusCode).toBe(429);
  });
});

describe("recover with a code", () => {
  it("waits after three wrong codes; a right code after the wait resets it", async () => {
    const s = await register();
    for (let i = 0; i < 3; i++) expect((await recover("00000-00000")).json().code).toBe("invalid_recovery");
    const limited = await recover(s.recoveryCodes[0]);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().retryAfterSeconds).toBeLessThanOrEqual(30);

    await elapse(31);
    expect((await recover(s.recoveryCodes[0])).statusCode).toBe(200);
    const { rows } = await pool.query(`SELECT 1 FROM auth_throttle WHERE scope = 'recover'`);
    expect(rows).toHaveLength(0);
  });

  it("is counted apart from sign-in", async () => {
    await register();
    for (let i = 0; i < 3; i++) await recover("00000-00000");
    expect((await login(PASSWORD)).statusCode).toBe(200);
  });

  it("does not count same_password as a failure (NC-1)", async () => {
    const s = await register();
    for (let i = 0; i < 4; i++) expect((await recover(s.recoveryCodes[0], PASSWORD)).json().code).toBe("same_password");
    expect((await recover(s.recoveryCodes[0])).statusCode).toBe(200);
  });
});

describe("reset links", () => {
  it("waits per IP after three wrong links", async () => {
    const check = (ip: string) =>
      app.inject({ method: "POST", url: "/auth/reset/check", payload: { token: "x".repeat(43) }, remoteAddress: ip });
    for (let i = 0; i < 3; i++) expect((await check("10.0.4.1")).json().code).toBe("invalid_reset_token");
    const limited = await check("10.0.4.1");
    expect(limited.statusCode).toBe(429);
    expect(limited.json().retryAfterSeconds).toBeGreaterThan(0);
    expect((await check("10.0.4.2")).json().code).toBe("invalid_reset_token");
  });
});
