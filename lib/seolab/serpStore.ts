// SEO Lab: DB-backed SERP snapshots, so a fetched keyword survives reloads, deploys and the daily
// Google cap. One row per (keyword, engine, region). Uses raw SQL through prisma so no schema
// migration is needed; the table is created on first use.
import prisma from '@/lib/prisma';

export interface SerpSnapshot {
  keyword: string;
  engine: string;
  region: string;
  row: any;
  serp: any;
  degraded: boolean;
  sourceEngine: string;
  fetchedAt: string;
}

let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS seolab_serp_snapshots (
      keyword       TEXT NOT NULL,
      engine        TEXT NOT NULL,
      region        TEXT NOT NULL DEFAULT 'IN',
      domain        TEXT NOT NULL DEFAULT '',
      row_json      JSONB NOT NULL,
      serp_json     JSONB NOT NULL,
      degraded      BOOLEAN NOT NULL DEFAULT FALSE,
      source_engine TEXT NOT NULL DEFAULT 'google',
      fetched_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (keyword, engine, region)
    )
  `);
  ensured = true;
}

export async function getSerpSnapshot(keyword: string, engine = 'google', region = 'IN'): Promise<SerpSnapshot | null> {
  await ensureTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT row_json, serp_json, degraded, source_engine, fetched_at
     FROM seolab_serp_snapshots
     WHERE keyword = $1 AND engine = $2 AND region = $3`,
    keyword, engine, region,
  );
  const r = rows?.[0];
  if (!r) return null;
  return {
    keyword,
    engine,
    region,
    row: r.row_json,
    serp: r.serp_json,
    degraded: Boolean(r.degraded),
    sourceEngine: r.source_engine,
    fetchedAt: new Date(r.fetched_at).toISOString(),
  };
}

export async function listSerpSnapshots(region = 'IN'): Promise<SerpSnapshot[]> {
  await ensureTable();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT keyword, engine, region, row_json, serp_json, degraded, source_engine, fetched_at
     FROM seolab_serp_snapshots
     WHERE region = $1
     ORDER BY fetched_at DESC
     LIMIT 500`,
    region,
  );
  return rows.map((r) => ({
    keyword: r.keyword,
    engine: r.engine,
    region: r.region,
    row: r.row_json,
    serp: r.serp_json,
    degraded: Boolean(r.degraded),
    sourceEngine: r.source_engine,
    fetchedAt: new Date(r.fetched_at).toISOString(),
  }));
}

export async function saveSerpSnapshot(snap: SerpSnapshot): Promise<void> {
  await ensureTable();
  await prisma.$executeRawUnsafe(
    `INSERT INTO seolab_serp_snapshots
       (keyword, engine, region, domain, row_json, serp_json, degraded, source_engine, fetched_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9::timestamptz)
     ON CONFLICT (keyword, engine, region) DO UPDATE SET
       domain = EXCLUDED.domain,
       row_json = EXCLUDED.row_json,
       serp_json = EXCLUDED.serp_json,
       degraded = EXCLUDED.degraded,
       source_engine = EXCLUDED.source_engine,
       fetched_at = EXCLUDED.fetched_at`,
    snap.keyword, snap.engine, snap.region, snap.row?.domain || '',
    JSON.stringify(snap.row ?? null), JSON.stringify(snap.serp ?? null),
    snap.degraded, snap.sourceEngine, snap.fetchedAt,
  );
}
