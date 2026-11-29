import { env } from "../config/env.js";
import { createPool } from "./pool.js";
import { runMigrations } from "./migrate.js";
import { ensureDatabase } from "./ensureDatabase.js";

const pool = createPool(env.DATABASE_URL);
try {
  const db = await ensureDatabase(env.DATABASE_URL);
  if (db.created) console.log(`Created the database "${db.name}" (it did not exist).`);
  const ran = await runMigrations(pool);
  if (ran.length === 0) console.log("No pending migrations.");
  else console.log(`Applied migrations:\n${ran.map((r) => `  - ${r}`).join("\n")}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
