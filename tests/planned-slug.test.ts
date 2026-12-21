// Blog addresses (lib/plannedSlug.ts): blogs that share a main keyword are different articles, so each
// must get its own URL. Every planned address is checked against the website, the blogs already sent
// there and the older blogs still in the pipeline. The website here is a small in-memory fake behind
// the signed connector; nothing reaches an outside service. Database parts need DATABASE_URL (local
// test database only). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const db = Boolean(process.env.DATABASE_URL);
const CONNECTOR = 'https://site.test/_bridge/dashboard-connector.php';
const SECRET = 'planned-slug-test-secret';
process.env.SITE_CONNECTOR_URL = CONNECTOR;
process.env.SITE_CONNECTOR_SECRET = SECRET;
process.env.SITE_URL = 'https://site.test';
process.env.SLACK_WEBHOOK_URL = '';

// ---- The fake website (same connector actions as tests/site-connector.test.ts) ----
const site = new Map<string, Record<string, any>>();
let nextId = 1;
const outside: string[] = [];
let slow = false;
globalThis.fetch = (async (url: any, init?: any) => {
  const u = String(url instanceof Request ? url.url : url);
  if (u !== CONNECTOR) {
    outside.push(u);
    throw new Error(`Network call in a test: ${u}`);
  }
  const body = String(init?.body || '');
  const ts = init?.headers?.['X-Dashboard-Timestamp'];
  const sig = init?.headers?.['X-Dashboard-Signature'];
  const reply = (status: number, json: any) => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  if (sig !== crypto.createHmac('sha256', SECRET).update(`${ts}\n${body}`).digest('hex')) return reply(401, { ok: false, error: 'bad signature' });
  const { action, data } = JSON.parse(body);
  if (slow) await new Promise((r) => setTimeout(r, 15));
  const now = '2026-12-21 10:00:00';
  switch (action) {
    case 'post.list':
      return reply(200, { ok: true, posts: [...site.values()].map(({ content, ...p }) => p) });
    case 'post.get': {
      const p = site.get(data.slug);
      return p ? reply(200, { ok: true, post: p }) : reply(404, { ok: false, error: 'not found' });
    }
    case 'post.create':
      if (site.has(data.slug)) return reply(409, { ok: false, error: 'slug taken' });
      site.set(data.slug, { ...data, id: nextId++, url: `/insights/${data.slug}/`, published_at: now, updated_at: now });
      return reply(200, { ok: true });
    default:
      return reply(400, { ok: false, error: `unknown action ${action}` });
  }
}) as any;

const KW = 'NRI tax filing in India';
const TITLES = [
  'NRI Tax Filing in India: A Step-by-Step Guide for 2026',
  'Why NRI Tax Filing in India Trips Up Even Sophisticated Taxpayers',
  'Common Mistakes in NRI Tax Filing in India',
  'NRI Tax Filing in India: Which ITR Form Should You Use?',
  'NRI Tax Filing in India After Moving to the US',
  'Do You Need a CA for NRI Tax Filing in India?',
];

// ---------------- Without the database: the address options themselves ----------------

test('each title on one keyword gives a different keyword-led address', async () => {
  const { slugCandidates } = await import('../lib/plannedSlug');
  const all = TITLES.map((t) => slugCandidates(KW, t));
  for (const c of all) {
    assert.equal(c[0], 'nri-tax-filing-india', 'the plain keyword address comes first');
    assert.ok(c[1].startsWith('nri-tax-filing-india-'), `the second option keeps the keyword: ${c[1]}`);
    assert.ok(c.every((s) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)), `clean URL words only: ${c}`);
    assert.ok(c.every((s) => s.split('-').length <= 8), `short addresses: ${c}`);
  }
  const second = all.map((c) => c[1]);
  assert.equal(new Set(second).size, second.length, `keyword + title addresses differ per blog: ${second.join(', ')}`);
});

test('the keyword written differently still gives the same base address', async () => {
  const { slugCandidates } = await import('../lib/plannedSlug');
  for (const kw of ['NRI Tax Filing in India', 'nri tax-filing in india', '  NRI tax filing, India ']) {
    assert.equal(slugCandidates(kw, TITLES[0])[0], 'nri-tax-filing-india', kw);
  }
});

// ---------------- With the database and the fake website ----------------

async function setup() {
  const prisma = (await import('../lib/prisma')).default;
  const batch = `planned-slug-test-${Date.now()}`;
  const kw = await prisma.keywords.create({ data: { keyword: KW, batch_name: batch, status: 'drafted' } });
  const ids: number[] = [];
  const add = async (title: string, status = 'pending_review') => {
    const d = await prisma.drafts.create({ data: { keyword_id: kw.id, title, status } });
    ids.push(d.id);
    return d;
  };
  const cleanup = async () => {
    await prisma.drafts.deleteMany({ where: { id: { in: ids } } });
    await prisma.keywords.deleteMany({ where: { batch_name: batch } });
  };
  return { prisma, add, cleanup };
}

const plan = async (d: { id: number; title: string | null; wp_post_id?: number | null }) => {
  const { plannedSlug } = await import('../lib/plannedSlug');
  return plannedSlug({ keyword: KW, title: d.title, draftId: d.id, ownPostId: d.wp_post_id ?? null });
};

test('six unpublished blogs on one keyword: six different planned addresses, oldest keeps the keyword', { skip: !db }, async () => {
  site.clear();
  const { add, cleanup } = await setup();
  try {
    const drafts: any[] = [];
    for (const t of TITLES) drafts.push(await add(t));
    const slugs: string[] = [];
    for (const d of drafts) slugs.push(await plan(d));
    assert.equal(slugs[0], 'nri-tax-filing-india');
    assert.equal(new Set(slugs).size, slugs.length, `all different: ${slugs.join(', ')}`);
    assert.ok(slugs.every((s) => !/-\d+$/.test(s) || s.endsWith('-2026')), `no -2 needed: ${slugs.join(', ')}`);
    // Asked again (a page reload): the same answer, so the preview does not jump around.
    for (let i = 0; i < drafts.length; i++) assert.equal(await plan(drafts[i]), slugs[i]);
  } finally {
    await cleanup();
  }
});

test('publishing them one after another: every blog goes live at the address it was shown', { skip: !db }, async () => {
  site.clear();
  const { prisma, add, cleanup } = await setup();
  const { publishPost } = await import('../lib/site');
  try {
    const drafts: any[] = [];
    for (const t of TITLES) drafts.push(await add(t, 'approved'));
    const shown: string[] = [];
    for (const d of drafts) shown.push(await plan(d));
    // Published newest first, the hardest order: each one must still keep the address it was shown.
    const links: string[] = [];
    for (let i = drafts.length - 1; i >= 0; i--) {
      const slug = await plan(drafts[i]);
      assert.equal(slug, shown[i], `blog ${i} keeps its shown address`);
      const post = await publishPost({ title: drafts[i].title!, contentHtml: '<p>x</p>', slug });
      assert.equal(post.link, `https://site.test/insights/${shown[i]}/`, 'live at that exact address, no -2');
      await prisma.drafts.update({ where: { id: drafts[i].id }, data: { status: 'published', wp_post_id: post.id, wp_post_url: post.link } });
      links.push(post.link);
    }
    assert.equal(new Set(links).size, TITLES.length, 'six live posts, six URLs');
    assert.equal(site.size, TITLES.length, 'no post was overwritten');
  } finally {
    await cleanup();
  }
});

test('a later blog on the same keyword, after the others are live, gets a fresh address', { skip: !db }, async () => {
  site.clear();
  const { prisma, add, cleanup } = await setup();
  const { publishPost } = await import('../lib/site');
  try {
    const first = await add(TITLES[0], 'approved');
    const s1 = await plan(first);
    const p1 = await publishPost({ title: TITLES[0], contentHtml: '<p>x</p>', slug: s1 });
    await prisma.drafts.update({ where: { id: first.id }, data: { status: 'published', wp_post_id: p1.id, wp_post_url: p1.link } });
    const later = await add(TITLES[1]);
    const s2 = await plan(later);
    assert.notEqual(s2, s1);
    assert.equal(s2, 'nri-tax-filing-india-trips-sophisticated-taxpayers');
  } finally {
    await cleanup();
  }
});

test('the keyword address already used on the website (not by the dashboard) is not suggested', { skip: !db }, async () => {
  site.clear();
  site.set('nri-tax-filing-india', { id: nextId++, slug: 'nri-tax-filing-india', title: 'An older page', status: 'published', url: '/insights/nri-tax-filing-india/' });
  const { add, cleanup } = await setup();
  try {
    const d = await add(TITLES[2]);
    assert.equal(await plan(d), 'nri-tax-filing-india-common-mistakes');
  } finally {
    await cleanup();
  }
});

test('a blog updating its own live post keeps its own address (not a collision with itself)', { skip: !db }, async () => {
  site.clear();
  const { prisma, add, cleanup } = await setup();
  const { publishPost } = await import('../lib/site');
  try {
    const d = await add(TITLES[0], 'approved');
    const slug = await plan(d);
    const post = await publishPost({ title: TITLES[0], contentHtml: '<p>x</p>', slug });
    const saved = await prisma.drafts.update({ where: { id: d.id }, data: { wp_post_id: post.id, wp_post_url: post.link } });
    assert.equal(await plan(saved), slug);
  } finally {
    await cleanup();
  }
});

test('two blogs with the very same title on one keyword still get different addresses', { skip: !db }, async () => {
  site.clear();
  const { add, cleanup } = await setup();
  try {
    const a = await add(TITLES[2]);
    const b = await add(TITLES[2]);
    const c = await add(TITLES[2]);
    const slugs = [await plan(a), await plan(b), await plan(c)];
    assert.equal(new Set(slugs).size, 3, slugs.join(', '));
  } finally {
    await cleanup();
  }
});

test('a rejected blog reserves no address; a newer blog never takes the older one\'s address', { skip: !db }, async () => {
  site.clear();
  const { add, cleanup } = await setup();
  try {
    const rejected = await add(TITLES[3], 'rejected');
    const older = await add(TITLES[0]);
    const newer = await add(TITLES[1]);
    assert.equal(await plan(older), 'nri-tax-filing-india', 'the rejected blog does not hold the keyword address');
    assert.notEqual(await plan(newer), 'nri-tax-filing-india');
    assert.ok(rejected.id < older.id);
  } finally {
    await cleanup();
  }
});

test('the review screen ("What goes live") shows the same unique address for each blog', { skip: !db }, async () => {
  site.clear();
  const { add, cleanup } = await setup();
  const { GET } = await import('../app/api/drafts/[id]/route');
  const { NextRequest } = await import('next/server');
  try {
    const drafts: any[] = [];
    for (const t of TITLES.slice(0, 3)) drafts.push(await add(t));
    const urls: string[] = [];
    for (const d of drafts) {
      const res = await GET(new NextRequest(`http://x/api/drafts/${d.id}`), { params: Promise.resolve({ id: String(d.id) }) });
      const j = await res.json();
      assert.equal(j.planned_url, `https://site.test/${await plan(d)}/`);
      urls.push(j.planned_url);
    }
    assert.equal(new Set(urls).size, 3, urls.join(', '));
  } finally {
    await cleanup();
  }
});

// Publishing as both publish paths do: choose the address, then create the post.
async function publishNow(d: { id: number; title: string | null }, lock: boolean) {
  const { publishPost } = await import('../lib/site');
  const { withAddressLock } = await import('../lib/strategy/publishLock');
  const go = async () => publishPost({ title: d.title!, contentHtml: '<p>x</p>', slug: await plan(d) });
  return lock ? withAddressLock(go) : go();
}

// Blogs the address reservation cannot see (not in the pipeline list), so only the lock keeps them apart.
const unseen = (title: string) => ({ id: null as unknown as number, title });

test('blogs on one keyword published in the same second: without the lock they clash (why it is needed)', async () => {
  site.clear();
  slow = true;
  try {
    const results = await Promise.allSettled([publishNow(unseen(TITLES[2]), false), publishNow(unseen(TITLES[2]), false)]);
    assert.ok(results.some((r) => r.status === 'rejected'), 'both chose the same free address; the website refuses the second post');
  } finally {
    slow = false;
  }
});

test('with the address lock: 5 blogs on one keyword published at the same instant get 5 addresses, all live', async () => {
  site.clear();
  slow = true;
  try {
    // The hardest case: same keyword AND same title, all published at once; plus different titles.
    const blogs = [TITLES[2], TITLES[2], TITLES[2], TITLES[0], TITLES[1]].map(unseen);
    const posts = await Promise.all(blogs.map((d) => publishNow(d, true)));
    const links = posts.map((p) => p.link);
    assert.equal(new Set(links).size, 5, links.join(', '));
    assert.equal(site.size, 5, 'all five are on the website, none overwritten or refused');
  } finally {
    slow = false;
  }
});

test('the address lock lets the next blog go on when one publish fails', async () => {
  const { withAddressLock } = await import('../lib/strategy/publishLock');
  await assert.rejects(withAddressLock(async () => { throw new Error('website down'); }));
  assert.equal(await withAddressLock(async () => 'next one runs'), 'next one runs');
});

test('nothing was sent anywhere but the fake website', () => {
  assert.deepEqual(outside, []);
});
