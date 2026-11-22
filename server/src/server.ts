import { env, startupWarnings } from "./config/env.js";
import { createPool } from "./db/pool.js";
import { runMigrations } from "./db/migrate.js";
import { DatabaseSetupError, ensureDatabase } from "./db/ensureDatabase.js";
import { buildApp } from "./app.js";
import { createSyncRepository } from "./modules/sync/sync.repository.js";
import { tlsWarnings } from "./modules/security/httpsOnly.js";

/** How often old tombstones are cleared (SYNC-06): once at start, then daily. */
const COMPACT_EVERY_MS = 24 * 60 * 60 * 1000;

for (const warning of [...startupWarnings(env), ...tlsWarnings(env)]) console.warn(`Warning: ${warning}`);

const pool = createPool(env.DATABASE_URL);

try {
  const db = await ensureDatabase(env.DATABASE_URL);
  if (db.created) console.log(`Created the database "${db.name}" (it did not exist).`);
  const ran = await runMigrations(pool);
  if (ran.length > 0) {
    console.log(`Applied ${ran.length} migration(s): ${ran.join(", ")}`);
  }
  const app = buildApp({ pool, env });

  let timer: NodeJS.Timeout | undefined;
  app.addHook("onClose", async () => clearInterval(timer));
  await app.listen({ host: env.HOST, port: env.PORT });

  if (env.SYNC_TOMBSTONE_DAYS > 0) {
    const repo = createSyncRepository(pool);
    const compact = () =>
      repo
        .compactTombstones(env.SYNC_TOMBSTONE_DAYS)
        .then((n) => {
          if (n > 0) app.log.info(`Cleared the content of ${n} old tombstone(s)`);
        })
        .catch((error: unknown) => app.log.error({ err: error }, "Tombstone compaction failed"));
    void compact();
    timer = setInterval(() => void compact(), COMPACT_EVERY_MS);
    timer.unref();
  }
} catch (error) {
  if (error instanceof DatabaseSetupError) console.error(`Failed to start Pharos API.\n${error.message}`);
  else console.error("Failed to start Pharos API:", error);
  await pool.end();
  process.exit(1);
}
