import { Client } from "pg";

/** Postgres error codes this module reacts to. */
const INVALID_CATALOG_NAME = "3D000"; // the database does not exist
const DUPLICATE_DATABASE = "42P04"; // someone else created it meanwhile

/** Databases every Postgres has, tried in order to run `CREATE DATABASE`. */
const MAINTENANCE_DATABASES = ["postgres", "template1"] as const;

/** The account a Postgres install starts with, which may create databases. */
const SUPERUSER = "postgres";

/** The database of `DATABASE_URL` is missing and Pharos could not create it.
 *  Its message says how to create it by hand (FIX-54). */
export class DatabaseSetupError extends Error {
  override name = "DatabaseSetupError";
}

/** Where the database lives, read from a connection string. */
export interface DatabaseTarget {
  name: string;
  host: string;
  port: string;
  user: string;
}

export function databaseTarget(connectionString: string): DatabaseTarget {
  const url = new URL(connectionString);
  return {
    name: decodeURIComponent(url.pathname.replace(/^\//, "")),
    host: url.hostname || "localhost",
    port: url.port || "5432",
    user: decodeURIComponent(url.username) || "postgres",
  };
}

/** `"name"`, with inner quotes doubled: the identifier as SQL. */
export function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** The text a person reads when the database cannot be created: why, and
 *  the two ways to create it by hand (psql or pgAdmin). */
export function manualCreateInstructions(
  target: DatabaseTarget,
  reason: string,
): string {
  // A plain name needs no quotes, so the command pastes the same in
  // PowerShell, cmd and bash; any other name is quoted for SQL.
  //
  // The account of DATABASE_URL may lack the right to create databases, so
  // the command runs as the superuser and hands the database to that account.
  const simple = (s: string) => /^[a-z_][a-z0-9_]*$/.test(s);
  const owner =
    target.user === SUPERUSER
      ? ""
      : ` OWNER ${simple(target.user) ? target.user : quoteIdentifier(target.user)}`;
  const sql = `CREATE DATABASE ${simple(target.name) ? target.name : quoteIdentifier(target.name)}${owner}`;
  const command = sql.includes('"') ? `-c '${sql}'` : `-c "${sql}"`;
  return [
    `The database "${target.name}" does not exist on ${target.host}:${target.port}, and Pharos could not create it: ${reason}`,
    "",
    `Create it by hand with an account that may create databases (usually "${SUPERUSER}"), then start the server again:`,
    `  - psql:    psql -U ${SUPERUSER} -h ${target.host} -p ${target.port} ${command}`,
    `  - pgAdmin: right-click Databases > Create > Database..., name "${target.name}", owner "${target.user}".`,
    "The server creates the tables itself when it starts (or run: cd server && npm run migrate).",
    `If "${target.name}" is not the database you meant, fix DATABASE_URL in .env.`,
  ].join("\n");
}

function codeOf(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withClient<T>(
  connectionString: string,
  use: (c: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

/**
 * Makes sure the database of `connectionString` exists, creating it when
 * Postgres says it does not (FIX-54): from a maintenance database of the same
 * server and with the same account. Returns whether it created it. Any other
 * connection error (server down, wrong password) is left for the caller to
 * report as it is. When the database is missing and cannot be created, throws
 * a `DatabaseSetupError` whose message says how to create it by hand.
 * `opts.maintenance` is for tests.
 */
export async function ensureDatabase(
  connectionString: string,
  opts: { maintenance?: readonly string[] } = {},
): Promise<{ created: boolean; name: string }> {
  const target = databaseTarget(connectionString);
  try {
    await withClient(connectionString, async () => undefined);
    return { created: false, name: target.name };
  } catch (error) {
    if (codeOf(error) !== INVALID_CATALOG_NAME) throw error;
  }

  if (!target.name) {
    throw new DatabaseSetupError(
      manualCreateInstructions(target, "DATABASE_URL names no database."),
    );
  }

  let reason = "no maintenance database to connect to.";
  for (const maintenance of opts.maintenance ?? MAINTENANCE_DATABASES) {
    const url = new URL(connectionString);
    url.pathname = `/${encodeURIComponent(maintenance)}`;
    try {
      await withClient(url.toString(), (c) =>
        c.query(`CREATE DATABASE ${quoteIdentifier(target.name)}`),
      );
      return { created: true, name: target.name };
    } catch (error) {
      if (codeOf(error) === DUPLICATE_DATABASE)
        return { created: false, name: target.name };
      reason = messageOf(error);
      // Only a missing maintenance database is worth another try.
      if (codeOf(error) !== INVALID_CATALOG_NAME) break;
    }
  }
  throw new DatabaseSetupError(manualCreateInstructions(target, reason));
}
