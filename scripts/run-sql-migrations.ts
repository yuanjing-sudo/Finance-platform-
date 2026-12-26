import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";

const pool = new Pool({
  host: process.env.SQL_HOST || "localhost",
  port: Number(process.env.SQL_PORT) || 5432,
  user: process.env.SQL_ADMIN_USER || process.env.SQL_USER || "postgres",
  password: process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD || "",
  database: process.env.SQL_DB_NAME || "cloud_sql_development_database",
  max: 1,
  connectionTimeoutMillis: 10_000,
  ssl: false,
});

async function run() {
  const directory = path.join(process.cwd(), "sql", "migrations");
  const files = (await readdir(directory))
    .filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/i.test(name))
    .sort((a, b) => a.localeCompare(b, "en"));

  if (files.length === 0) throw new Error(`No SQL migrations found in ${directory}.`);

  const client = await pool.connect();
  let lockAcquired = false;
  try {
    // Serialize deploy-time migration runners across app instances.
    await client.query('SELECT pg_advisory_lock(714927341::bigint)');
    lockAcquired = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS app_sql_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    for (const name of files) {
      const sql = await readFile(path.join(directory, name), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const existing = await client.query<{ checksum: string }>(
        "SELECT checksum FROM app_sql_migrations WHERE name = $1",
        [name],
      );

      if (existing.rowCount) {
        if (existing.rows[0].checksum !== checksum) {
          throw new Error(`Applied migration ${name} has changed. Create a new migration instead of editing history.`);
        }
        continue;
      }

      await client.query("BEGIN");
      try {
        // No bind parameters are supplied: node-postgres executes this migration
        // as a simple-query batch, allowing ordinary multi-statement SQL and DO blocks.
        await client.query(sql);
        await client.query(
          "INSERT INTO app_sql_migrations (name, checksum) VALUES ($1, $2)",
          [name, checksum],
        );
        await client.query("COMMIT");
        process.stdout.write(`Applied SQL migration ${name}\n`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`SQL migration ${name} failed; transaction rolled back.`, { cause: error });
      }
    }
  } finally {
    try {
      if (lockAcquired) await client.query('SELECT pg_advisory_unlock(714927341::bigint)');
    } finally {
      client.release();
      await pool.end();
    }
  }
}

run().catch((error: unknown) => {
  process.stderr.write(`SQL migration runner failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
