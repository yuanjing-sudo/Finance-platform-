import { defineConfig } from 'drizzle-kit';

const databaseUrl = process.env.DATABASE_URL?.trim();

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: databaseUrl
    ? { url: databaseUrl }
    : {
        host: process.env.SQL_HOST ?? '127.0.0.1',
        port: Number(process.env.SQL_PORT) || 5432,
        user: process.env.SQL_USER ?? 'postgres',
        password: process.env.SQL_PASSWORD ?? '',
        database: process.env.SQL_DB_NAME ?? 'finance_platform',
        ssl: process.env.SQL_SSL === 'true',
      },
  strict: true,
  verbose: true,
});
