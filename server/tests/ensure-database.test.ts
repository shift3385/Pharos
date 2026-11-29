import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  DatabaseSetupError,
  databaseTarget,
  ensureDatabase,
  manualCreateInstructions,
} from "../src/db/ensureDatabase";
import { TEST_DATABASE_URL } from "./helpers";

// FIX-54: the server creates the database of DATABASE_URL when it is missing,
// and says how to create it by hand when it cannot.

/** A connection string to a database of this test's own, on the test server. */
function urlFor(name: string): string {
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.toString();
}

async function adminQuery(text: string, values: unknown[] = []) {
  const client = new Client({ connectionString: urlFor("postgres") });
  await client.connect();
  try {
    return await client.query(text, values);
  } finally {
    await client.end();
  }
}

async function exists(name: string): Promise<boolean> {
  const { rows } = await adminQuery(
    "SELECT 1 FROM pg_database WHERE datname = $1",
    [name],
  );
  return rows.length === 1;
}

const suffix = randomBytes(4).toString("hex");
// One plain name and one that needs quoting in SQL.
const plain = `pharos_test_ensure_${suffix}`;
const quoted = `pharos-test-Ensure-${suffix}`;

afterAll(async () => {
  for (const name of [plain, quoted]) {
    await adminQuery(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }
});

describe("ensureDatabase", () => {
  it("creates a missing database, then finds it already there", async () => {
    expect(await exists(plain)).toBe(false);

    expect(await ensureDatabase(urlFor(plain))).toEqual({
      created: true,
      name: plain,
    });
    expect(await exists(plain)).toBe(true);

    expect(await ensureDatabase(urlFor(plain))).toEqual({
      created: false,
      name: plain,
    });
  });

  it("quotes a name that SQL would otherwise change or reject", async () => {
    expect(await ensureDatabase(urlFor(quoted))).toEqual({
      created: true,
      name: quoted,
    });
    expect(await exists(quoted)).toBe(true);
  });

  it("leaves the existing test database alone", async () => {
    const name = databaseTarget(TEST_DATABASE_URL).name;
    expect(await ensureDatabase(TEST_DATABASE_URL)).toEqual({
      created: false,
      name,
    });
  });

  it("when it cannot create it, says how to create it by hand", async () => {
    const name = `pharos_test_ensure_never_${suffix}`;
    const error = await ensureDatabase(urlFor(name), {
      maintenance: [`pharos_test_no_such_db_${suffix}`],
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DatabaseSetupError);
    const message = (error as Error).message;
    expect(message).toContain(`The database "${name}" does not exist`);
    expect(message).toContain(`-c "CREATE DATABASE ${name}"`);
    expect(message).toContain("pgAdmin");
    expect(message).toContain("DATABASE_URL");
    expect(await exists(name)).toBe(false);
  });

  it("passes other connection errors through unchanged", async () => {
    const url = new URL(TEST_DATABASE_URL);
    url.password = "certainly-not-the-password";
    const error = await ensureDatabase(url.toString()).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(DatabaseSetupError);
  });
});

describe("manualCreateInstructions", () => {
  const target = {
    name: "pharos_db",
    host: "localhost",
    port: "5432",
    user: "postgres",
  };

  it("gives a psql command that pastes into any shell, and the pgAdmin path", () => {
    const text = manualCreateInstructions(
      target,
      "permission denied to create database",
    );
    expect(text).toContain(
      "could not create it: permission denied to create database",
    );
    expect(text).toContain(
      'psql -U postgres -h localhost -p 5432 -c "CREATE DATABASE pharos_db"',
    );
    expect(text).toContain('name "pharos_db", owner "postgres"');
  });

  it("quotes a name that needs it", () => {
    const text = manualCreateInstructions(
      { ...target, name: 'odd-"Name' },
      "x",
    );
    expect(text).toContain(`-c 'CREATE DATABASE "odd-""Name"'`);
  });

  it("runs as postgres and hands the database to an account that may not create one", () => {
    const text = manualCreateInstructions(
      { ...target, user: "pharos_app" },
      "permission denied",
    );
    expect(text).toContain(
      'psql -U postgres -h localhost -p 5432 -c "CREATE DATABASE pharos_db OWNER pharos_app"',
    );
    expect(text).toContain('owner "pharos_app"');
  });
});

describe("databaseTarget", () => {
  it("reads the parts of a connection string, with Postgres' defaults", () => {
    expect(
      databaseTarget("postgres://u:p@db.example:6543/pharos%20db"),
    ).toEqual({
      name: "pharos db",
      host: "db.example",
      port: "6543",
      user: "u",
    });
    expect(databaseTarget("postgres://localhost/x")).toMatchObject({
      port: "5432",
      user: "postgres",
    });
  });
});
