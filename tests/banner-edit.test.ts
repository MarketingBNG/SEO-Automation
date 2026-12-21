// Banner editing by hand in Drafts & Review (lib/bannerEdit.ts, POST /api/drafts/[id]/cover with
// action 'text' or 'edited'): no AI and no outside call. The edited banner is a preview until it is
// kept with 'use'; keeping it resets the "Banner checked" tick, so a person checks it again.
// Database parts need DATABASE_URL (local test database only). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';

const db = Boolean(process.env.DATABASE_URL);
process.env.UPLOADS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'banner-edit-'));
process.env.BLOB_READ_WRITE_TOKEN = '';
const outside: string[] = [];
globalThis.fetch = (async (url: any) => {
  outside.push(String(url));
  throw new Error(`Network call in a test: ${url}`);
}) as any;

const png = (w: number, h: number, color = '#123456') => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
const dataUrl = (buf: Buffer, type = 'png') => `data:image/${type};base64,${buf.toString('base64')}`;

test('typed words are checked: white words needed, lengths capped, a real background design', async () => {
  const { bannerTextFrom } = await import('../lib/bannerEdit');
  assert.deepEqual(bannerTextFrom({ white: '  NRI Tax Filing ', gold: 'in India', byline: 'Harsh Jain', design: 2 }), { white: 'NRI Tax Filing', gold: 'in India', byline: 'Harsh Jain', design: 2 });
  assert.match((bannerTextFrom({ white: '   ', gold: 'x' }) as any).error, /white words/);
  assert.match((bannerTextFrom({ white: 'A', design: 9 }) as any).error, /background/);
  assert.match((bannerTextFrom({ white: 'x'.repeat(90), gold: 'y'.repeat(90) }) as any).error, /too long/);
  assert.equal((bannerTextFrom({ white: 'a\u0000b\nc' }) as any).white, 'a b c', 'control characters and line breaks become spaces');
});

test('the house banner is drawn with exactly the typed words: different words give a different picture', async () => {
  const { textBanner } = await import('../lib/bannerEdit');
  const { readFile } = await import('../lib/storage');
  const a = await textBanner(1, { white: 'NRI Tax Filing in India', gold: 'Trips Up Taxpayers', byline: 'Harsh Jain', design: 0 });
  const b = await textBanner(1, { white: 'NRI Tax Filing in India', gold: 'Common Mistakes', byline: 'Harsh Jain', design: 0 });
  const c = await textBanner(1, { white: 'NRI Tax Filing in India', gold: 'Trips Up Taxpayers', byline: '', design: 3 });
  for (const k of [a, b, c]) {
    assert.match(k, /^covers\/candidate-1-edit-\d+\.png$/);
    const meta = await sharp((await readFile(k))!).metadata();
    assert.equal(`${meta.width}x${meta.height}`, '1200x630');
  }
  const [ba, bb, bc] = await Promise.all([a, b, c].map(async (k) => (await readFile(k))!.toString('base64')));
  assert.notEqual(ba, bb, 'new gold words change the banner');
  assert.notEqual(ba, bc, 'another background and no byline change the banner');
});

test('an edited picture is saved as a clean 1200x630 JPEG; anything that is not a picture is refused', async () => {
  const { editedBanner, MAX_EDITED_BYTES } = await import('../lib/bannerEdit');
  const { readFile } = await import('../lib/storage');
  const ok = await editedBanner(7, dataUrl(await png(1200, 630)));
  assert.equal(typeof ok, 'string');
  const meta = await sharp((await readFile(ok as string))!).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [1200, 630, 'jpeg']);
  // Another size is fitted to the banner size.
  const odd = await editedBanner(7, dataUrl(await sharp(await png(600, 400)).jpeg().toBuffer(), 'jpeg'));
  assert.equal((await sharp((await readFile(odd as string))!).metadata()).width, 1200);
  assert.match((await editedBanner(7, 'hello') as any).error, /did not arrive as a picture/);
  assert.match((await editedBanner(7, 'data:image/svg+xml;base64,PHN2Zz4=') as any).error, /did not arrive as a picture/);
  assert.match((await editedBanner(7, `data:image/png;base64,${Buffer.from('not a png').toString('base64')}`) as any).error, /can be read|not a PNG/);
  assert.match((await editedBanner(7, `data:image/png;base64,${Buffer.alloc(MAX_EDITED_BYTES + 10).toString('base64')}`) as any).error, /too large/);
});

async function call(id: number, body: any) {
  const { POST } = await import('../app/api/drafts/[id]/cover/route');
  const { NextRequest } = await import('next/server');
  const res = await POST(new NextRequest(`http://x/api/drafts/${id}/cover`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }), { params: Promise.resolve({ id: String(id) }) });
  return { status: res.status, json: (await res.json()) as any };
}

test('in Drafts & Review: edit, keep, and the "Banner checked" tick is reset for a fresh check', { skip: !db }, async () => {
  const prisma = (await import('../lib/prisma')).default;
  const { setTicks, checklistState } = await import('../lib/publishChecklist');
  const batch = `banner-edit-test-${Date.now()}`;
  const kw = await prisma.keywords.create({ data: { keyword: 'NRI tax filing in India', batch_name: batch, status: 'drafted' } });
  const { saveFile } = await import('../lib/storage');
  const first = await saveFile(`covers/first-${Date.now()}.png`, await png(1200, 630, '#0B1430'), 'image/png');
  const d = await prisma.drafts.create({ data: { keyword_id: kw.id, title: 'Why NRI Tax Filing in India Trips Up Even Sophisticated Taxpayers', status: 'pending_review', featured_image_path: first } });
  try {
    await setTicks(d.id, { banner: true }, 'reviewer@test');
    const tickedBefore = (await checklistState((await prisma.drafts.findUnique({ where: { id: d.id } }))!)).items.find((i) => i.key === 'banner')!;
    assert.equal(tickedBefore.ticked, true);

    // Edit text: a preview only, the banner is not changed yet.
    const t = await call(d.id, { action: 'text', white: 'NRI Tax Filing in India', gold: 'Trips Up Taxpayers', byline: 'Harsh Jain', design: 1 });
    assert.equal(t.status, 200, JSON.stringify(t.json));
    assert.equal(t.json.url, `/api/uploads/${t.json.key}`);
    assert.equal((await prisma.drafts.findUnique({ where: { id: d.id } }))!.featured_image_path, first, 'a preview does not change the banner');

    // Edit picture, then keep it: it becomes the draft's banner.
    const e = await call(d.id, { action: 'edited', image: dataUrl(await png(1200, 630, '#204060')) });
    assert.equal(e.status, 200, JSON.stringify(e.json));
    const u = await call(d.id, { action: 'use', key: e.json.key });
    assert.equal(u.status, 200);
    const after = (await prisma.drafts.findUnique({ where: { id: d.id } }))!;
    assert.equal(after.featured_image_path, e.json.key);
    const banner = (await checklistState(after)).items.find((i) => i.key === 'banner')!;
    assert.equal(banner.ticked, false, 'the edited banner must be checked again');
    assert.equal(banner.reset, true, 'shown as reset, so the reviewer knows why');
    const log = await prisma.activity_log.findFirst({ where: { entity_id: d.id, action: 'draft.creative_uploaded' }, orderBy: { id: 'desc' } });
    assert.match(String(log?.details), /banner edited by hand/);

    // Bad input is refused with a clear reason.
    assert.equal((await call(d.id, { action: 'text', white: '' })).status, 400);
    assert.equal((await call(d.id, { action: 'edited', image: 'nope' })).status, 400);
    // A key that is not an edited preview cannot be kept.
    assert.equal((await call(d.id, { action: 'use', key: '../.env' })).status, 400);

    // A blog already on the website keeps its banner.
    await prisma.drafts.update({ where: { id: d.id }, data: { wp_post_url: 'https://usaindiacfo.com/x/' } });
    assert.equal((await call(d.id, { action: 'text', white: 'Anything' })).status, 409);
    assert.equal((await call(d.id, { action: 'edited', image: dataUrl(await png(1200, 630)) })).status, 409);
  } finally {
    await prisma.activity_log.deleteMany({ where: { entity_id: d.id, entity_type: 'draft' } }).catch(() => {});
    await prisma.drafts.deleteMany({ where: { id: d.id } });
    await prisma.keywords.deleteMany({ where: { batch_name: batch } });
  }
});

test('no AI or outside service was called', () => {
  assert.deepEqual(outside, []);
});
