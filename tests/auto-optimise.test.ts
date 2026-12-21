// Optimise for SEO by itself (lib/autoOptimise.ts): which blogs it picks, how many at a time, and when
// it waits. The AI is not reachable in this test (every outside call fails), so each run fails at its
// first AI step: nothing is spent, and the "tried twice, then left for a person" rule is tested too.
// Needs DATABASE_URL (local test database only). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';

const db = Boolean(process.env.DATABASE_URL);
const outside: string[] = [];
globalThis.fetch = (async (url: any) => {
  const u = String(url instanceof Request ? url.url : url);
  outside.push(u);
  // The AI answers "bad request" at once (not retried, spends nothing): each run fails at its first AI step.
  if (u.includes('api.anthropic.com')) return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'test: the AI is not reachable here' } }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  throw new Error(`Network call in a test: ${u}`);
}) as any;
process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
process.env.SLACK_WEBHOOK_URL = '';

const body = (n: number) => `<h2>Intro</h2><p>${Array.from({ length: n }, (_, i) => `word${i}`).join(' ')}</p>`;

async function setup() {
  const prisma = (await import('../lib/prisma')).default;
  const settings = await import('../lib/settings');
  const batch = `auto-optimise-test-${Date.now()}`;
  const kw = await prisma.keywords.create({ data: { keyword: 'NRI tax filing in India', batch_name: batch, status: 'drafted' } });
  const ids: number[] = [];
  const add = async (data: Record<string, any>) => {
    const d = await prisma.drafts.create({ data: { keyword_id: kw.id, title: `Blog ${ids.length + 1}`, status: 'pending_review', content_html: body(300), ...data } });
    ids.push(d.id);
    return d.id;
  };
  // Older test blogs in the shared test database would be picked first: they are moved out of review.
  const parked = (await prisma.drafts.findMany({ where: { status: 'pending_review' }, select: { id: true } })).map((d) => d.id);
  await prisma.drafts.updateMany({ where: { id: { in: parked } }, data: { status: 'rejected' } });
  const saved = { paused: await settings.get('ai_paused'), auto: await settings.get('auto_optimise') };
  await settings.set('ai_paused', '0');
  await settings.set('auto_optimise', 'on');
  const cleanup = async () => {
    await prisma.blog_audits.deleteMany({ where: { draft_id: { in: ids } } });
    await prisma.activity_log.deleteMany({ where: { entity_type: 'draft', entity_id: { in: ids } } }).catch(() => {});
    await prisma.content_changes.deleteMany({ where: { entity_type: 'draft', entity_id: { in: ids } } }).catch(() => {});
    await prisma.drafts.deleteMany({ where: { id: { in: ids } } });
    await prisma.keywords.deleteMany({ where: { batch_name: batch } });
    await prisma.drafts.updateMany({ where: { id: { in: parked } }, data: { status: 'pending_review' } });
    await settings.set('ai_paused', saved.paused ?? '0');
    await settings.set('auto_optimise', saved.auto ?? 'on');
  };
  return { prisma, settings, add, cleanup };
}

// Waits until no optimisation is running (each fails at its first AI step here).
async function settle() {
  const { optimisingCount } = await import('../lib/optimise');
  for (let i = 0; i < 1200 && optimisingCount() > 0; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(optimisingCount(), 0, 'the runs finished');
}

test('picks only blogs in review with real text, never approved, live, article or near-empty ones', { skip: !db }, async () => {
  const { add, cleanup } = await setup();
  const { blogsToOptimise } = await import('../lib/autoOptimise');
  try {
    const ok = await add({});
    await add({ status: 'approved' });
    await add({ status: 'published', wp_post_url: 'https://usaindiacfo.com/a/' });
    await add({ wp_post_url: 'https://usaindiacfo.com/b/' });
    await add({ kind: 'article' });
    await add({ content_html: body(40) });
    await add({ status: 'in_progress' });
    assert.deepEqual(await blogsToOptimise(), [ok]);
  } finally {
    await cleanup();
  }
});

test('a blog already optimised (by the button or earlier) is not optimised again', { skip: !db }, async () => {
  const { prisma, add, cleanup } = await setup();
  const { blogsToOptimise } = await import('../lib/autoOptimise');
  try {
    const done = await add({});
    const fresh = await add({});
    await prisma.blog_audits.create({ data: { title: 'x', content_html: 'x', word_count: 1, audit_status: 'ready', issues: '[]', suggestions: '[]', facts: '[]', draft_id: done, mode: 'optimise' } });
    assert.deepEqual(await blogsToOptimise(), [fresh]);
  } finally {
    await cleanup();
  }
});

test('an optimise cut off by a restart (a deploy) is tried again, not taken as done', { skip: !db }, async () => {
  const { prisma, add, cleanup } = await setup();
  const { blogsToOptimise } = await import('../lib/autoOptimise');
  try {
    const cut = await add({});
    await prisma.blog_audits.create({ data: { title: 'x', content_html: 'x', word_count: 1, audit_status: 'running', issues: '[]', suggestions: '[]', facts: '[]', draft_id: cut, mode: 'optimise' } });
    assert.deepEqual(await blogsToOptimise(), [cut], 'one more try after being cut off');
    await prisma.blog_audits.create({ data: { title: 'x', content_html: 'x', word_count: 1, audit_status: 'running', issues: '[]', suggestions: '[]', facts: '[]', draft_id: cut, mode: 'optimise' } });
    assert.deepEqual(await blogsToOptimise(), [], 'cut off twice: left for a person');
  } finally {
    await cleanup();
  }
});

test('waits while AI work is paused, in Testing mode, or when turned off', { skip: !db }, async () => {
  const { settings, add, cleanup } = await setup();
  const { autoOptimiseDrafts } = await import('../lib/autoOptimise');
  try {
    await add({});
    await settings.set('ai_paused', '1');
    assert.deepEqual(await autoOptimiseDrafts(), { started: [], skipped: 'AI work is paused' });
    await settings.set('ai_paused', '0');
    await settings.set('auto_optimise', 'off');
    assert.deepEqual(await autoOptimiseDrafts(), { started: [], skipped: 'turned off' });
    await settings.set('auto_optimise', 'on');
    (globalThis as any).__AI_MODE_PIN = 'testing';
    try {
      assert.deepEqual(await autoOptimiseDrafts(), { started: [], skipped: 'Testing mode' });
    } finally {
      (globalThis as any).__AI_MODE_PIN = 'live';
    }
  } finally {
    await cleanup();
  }
});

test('runs by itself, oldest first, at most 2 at a time; each blog is tried twice at most', { skip: !db }, async () => {
  const { add, cleanup } = await setup();
  const { autoOptimiseDrafts, blogsToOptimise, AUTO_ACTOR } = await import('../lib/autoOptimise');
  try {
    const a = await add({});
    const b = await add({});
    const c = await add({});
    // First scheduler run: the two oldest start (no button pressed).
    const r1 = await autoOptimiseDrafts();
    assert.deepEqual(r1.started, [a, b]);
    // While they run, nothing more starts.
    const busy = await autoOptimiseDrafts();
    if (busy.started.length === 0) assert.equal(busy.skipped, 'optimisations already running');
    await settle();
    // Their AI step failed here: each gets one more try, then the third blog's turn comes.
    const r2 = await autoOptimiseDrafts();
    assert.ok(r2.started.length > 0);
    await settle();
    for (let i = 0; i < 6; i++) {
      await autoOptimiseDrafts();
      await settle();
    }
    const prisma = (await import('../lib/prisma')).default;
    for (const id of [a, b, c]) {
      const tries = await prisma.blog_audits.count({ where: { draft_id: id, mode: 'optimise' } });
      assert.equal(tries, 2, `blog ${id} tried exactly twice`);
    }
    assert.deepEqual(await blogsToOptimise(), [], 'after two failed tries a blog is left for a person');
    const log = await prisma.activity_log.findFirst({ where: { entity_type: 'draft', entity_id: a, action: { in: ['draft.optimise_failed', 'draft.optimised'] } } });
    assert.ok(log, 'each run is in the Activity Log');
    assert.ok(AUTO_ACTOR.includes('Automatic'));
  } finally {
    await cleanup();
  }
});

test('no real AI or outside service was reached', () => {
  assert.ok(outside.every((u) => u.includes('api.anthropic.com')), outside.join(', '));
});
