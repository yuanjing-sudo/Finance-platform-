import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  return new Pool({
    ...(connectionString
      ? { connectionString }
      : {
          host: process.env.SQL_HOST,
          port: Number(process.env.SQL_PORT) || 5432,
          user: process.env.SQL_USER,
          password: process.env.SQL_PASSWORD,
          database: process.env.SQL_DB_NAME,
        }),
    max: 16,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: process.env.SQL_SSL === 'true'
      ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED !== 'false' }
      : false,
  });
}

// Single shared connection pool created lazily with zero eager startup probes.
export const pool = createPool();

const poolEventSource = pool as unknown as { on(event: 'error', listener: (err: Error) => void): void };
poolEventSource.on('error', (err: Error) => {
  console.error('Unexpected PostgreSQL pool error:', err instanceof Error ? err.message : 'Unknown error');
});

export const db = drizzle(pool, { schema });

export type Database = typeof db;
