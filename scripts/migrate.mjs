// Runs db/001_init.sql against the database in DATABASE_URL (or POSTGRES_URL), through lib/db.js.
// Idempotent: every statement is CREATE ... IF NOT EXISTS. Prints only counts, never the URL.
//   node --env-file=.env.local scripts/migrate.mjs      (after `vercel env pull .env.local`)
import { createDb, dbConfigured, splitSql } from '../lib/db.js';
import { schemaSql } from '../lib/dbapi.js';

export async function migrate({ env = process.env, fetchImpl } = {}) {
  if (!dbConfigured(env)) return { ok: false, error: 'DATABASE_URL / POSTGRES_URL not set' };
  const statements = splitSql(schemaSql());
  try {
    await createDb({ env, fetchImpl, timeoutMs: 15000 }).batch(statements.map((q) => [q, []]));
    return { ok: true, statements: statements.length };
  } catch { return { ok: false, error: 'migration failed' }; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await migrate();
  console.log(out.ok ? `migrated: ${out.statements} statements` : out.error);
  process.exit(out.ok ? 0 : 1);
}
