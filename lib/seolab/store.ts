// SEO Lab storage in Postgres (Coolify), so nothing the lab keeps lives on the container's disk: a deploy or
// restart keeps the Google cache, the ban guard's daily counts and rests, the rank-depth memory and the lab
// strategy. One small key -> value table of the lab's own, created on first use like
// seolab_serp_snapshots (no migration, no production table touched).
// Values are stored as JSON text, not JSONB: page text can hold \u0000, which JSONB refuses.
import prisma from '@/lib/prisma';

let ensured: Promise<void> | null = null;
function ensure(): Promise<void> {
  if (!ensured) {
    ensured = prisma
      .$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS seolab_store (
           key        TEXT PRIMARY KEY,
           value      TEXT NOT NULL,
           updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         )`
      )
      .then(() => undefined)
      .catch((e) => {
        ensured = null;
        throw e;
      });
  }
  return ensured;
}

export type Stored<T> = { value: T; at: number };

export async function kvGet<T>(key: string): Promise<Stored<T> | null> {
  await ensure();
  const rows = await prisma.$queryRawUnsafe<{ value: string; updated_at: Date }[]>(
    'SELECT value, updated_at FROM seolab_store WHERE key = $1',
    key
  );
  if (!rows.length) return null;
  try {
    return { value: JSON.parse(rows[0].value) as T, at: new Date(rows[0].updated_at).getTime() };
  } catch {
    return null;
  }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await ensure();
  await prisma.$executeRawUnsafe(
    `INSERT INTO seolab_store (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    key,
    JSON.stringify(value)
  );
}

// Read, change and write one key as one step: the row is locked, so two server processes (the cluster runs
// several) or the daily script never overwrite each other's change. `change` may throw to cancel the write.
export async function kvUpdate<T>(key: string, empty: T, change: (cur: T) => T): Promise<T> {
  await ensure();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `INSERT INTO seolab_store (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      key,
      JSON.stringify(empty)
    );
    const rows = await tx.$queryRawUnsafe<{ value: string }[]>('SELECT value FROM seolab_store WHERE key = $1 FOR UPDATE', key);
    let cur: T = empty;
    try {
      cur = JSON.parse(rows[0]?.value ?? 'null') ?? empty;
    } catch {}
    const next = change(cur);
    await tx.$executeRawUnsafe('UPDATE seolab_store SET value = $2, updated_at = NOW() WHERE key = $1', key, JSON.stringify(next));
    return next;
  });
}

// Keys under a prefix, newest key last (keys carry their date, e.g. strategy:2026-12-01), without the values.
export async function kvKeys(prefix: string): Promise<string[]> {
  await ensure();
  const rows = await prisma.$queryRawUnsafe<{ key: string }[]>(
    `SELECT key FROM seolab_store WHERE key LIKE $1 ORDER BY key`,
    prefix.replace(/[\\%_]/g, (c) => `\\${c}`) + '%'
  );
  return rows.map((r) => r.key);
}

// Drops entries under a prefix not written for `olderThanMs` (used for the search cache).
export async function kvPrune(prefix: string, olderThanMs: number): Promise<void> {
  await ensure();
  await prisma.$executeRawUnsafe(
    `DELETE FROM seolab_store WHERE key LIKE $1 AND updated_at < NOW() - ($2::bigint * INTERVAL '1 millisecond')`,
    prefix.replace(/[\\%_]/g, (c) => `\\${c}`) + '%',
    Math.round(olderThanMs)
  );
}
