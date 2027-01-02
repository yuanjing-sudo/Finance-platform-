import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pool } from "../src/db/index.ts";

if (!process.env.DATABASE_URL?.trim() && !process.env.SQL_HOST?.trim() && !process.env.SQL_DB_NAME?.trim()) {
  throw new Error("Configure DATABASE_URL or SQL_HOST/SQL_DB_NAME before running market-data migrations.");
}
const directory = path.resolve(process.cwd(), "server/db/migrations");
const client = await pool.connect();
try {
  await client.query("SELECT pg_advisory_lock(742910261)");
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  const files = (await readdir(directory)).filter((file) => /^\d+.*\.sql$/.test(file)).sort();
  for (const file of files) {
    const exists = await client.query("SELECT 1 FROM schema_migrations WHERE name=$1", [file]);
    if (exists.rowCount) continue;
    const sql = (await readFile(path.join(directory, file), "utf8"))
      .replace(/^\s*BEGIN\s*;/im, "")
      .replace(/^\s*COMMIT\s*;\s*$/im, "");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(name) VALUES($1)", [file]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    process.stdout.write(`Applied ${file}\n`);
  }
} finally {
  try { await client.query("SELECT pg_advisory_unlock(742910261)"); }
  finally { client.release(); await pool.end(); }
}
