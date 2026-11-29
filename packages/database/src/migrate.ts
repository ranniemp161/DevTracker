/**
 * Applies pending migrations and exits: `node packages/database/dist/migrate.js`.
 *
 * The API container runs it as Railway's pre-deploy command, so a failed migration stops the
 * deploy before the new version takes traffic (decision record 0035). It records migrations in
 * the same table as `drizzle.config.ts`, so it and `pnpm db:migrate` share one history.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { migrationsFolder } from './index.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString, max: 1 });
try {
  await migrate(drizzle({ client: pool }), {
    migrationsFolder,
    migrationsTable: '__drizzle_migrations',
    migrationsSchema: 'public',
  });
  process.stdout.write('Migrations are up to date.\n');
} finally {
  await pool.end();
}
