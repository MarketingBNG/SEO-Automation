import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { makeCover } from '@/lib/cover';
import { readFile, mimeFor } from '@/lib/storage';
import { sqlNow } from '@/lib/time';
import * as activity from '@/lib/activity';
import { getActor } from '@/lib/auth';
import { methodNotAllowed, toId } from '../../../_lib/http';
import { newPhotoCover } from '@/lib/draftActions';

export const runtime = 'nodejs';

const g = globalThis as unknown as { __coverCache?: Map<string, Buffer>; __coverDrawing?: Map<string, Promise<Buffer>> };
const covers = (g.__coverCache ||= new Map<string, Buffer>());
// A cover being drawn right now is shared: a list that asks for the same cover many times at once
// (or many people opening it) draws it once instead of once per request.
const drawing = (g.__coverDrawing ||= new Map<string, Promise<Buffer>>());
// At most two covers are drawn at a time. Each takes about half a second of CPU on every core
// (fonts, crop, PNG); a list asking for dozens at once otherwise slowed every other page and API
// call on the server by a factor of four while it lasted.
const DRAW_AT_ONCE = 2;
const gate = globalThis as unknown as { __coverSlots?: { busy: number; waiting: (() => void)[] } };
const slots = (gate.__coverSlots ||= { busy: 0, waiting: [] });
async function drawLimited(title: string, author: string | null): Promise<Buffer> {
  if (slots.busy >= DRAW_AT_ONCE) await new Promise<void>((ok) => slots.waiting.push(ok));
  else slots.busy++;
  try {
    return await makeCover(title, author);
  } finally {
    const next = slots.waiting.shift();
    if (next) next();
    else slots.busy--;
  }
}

// GET /api/drafts/[id]/cover: the featured image the post will carry: the uploaded one, or the
// branded cover the dashboard makes from the title and author.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = toId((await params).id);
  const draft: any = await prisma.drafts.findUnique({ where: { id }, include: { keyword: { select: { keyword: true } } } });
  if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  if (draft.featured_image_path) {
    const buf = await readFile(draft.featured_image_path);
    if (buf) return new Response(new Uint8Array(buf), { headers: { 'Content-Type': mimeFor(draft.featured_image_path), 'Cache-Control': 'private, max-age=60' } });
  }
  const row = await prisma.blog_schedule.findFirst({ where: { draft_id: id }, select: { author: true } });
  const title = draft.title || draft.keyword?.keyword || 'Untitled';
  const author = row?.author || draft.author || null;
  // The branded cover is drawn once per title and author; lists show many at a time.
  const key = `${title}|${author || ''}`;
  let png = covers.get(key);
  if (!png) {
    let job = drawing.get(key);
    if (!job) {
      job = drawLimited(title, author)
        .then((buf) => {
          covers.set(key, buf);
          if (covers.size > 100) covers.delete(covers.keys().next().value as string);
          return buf;
        })
        .finally(() => drawing.delete(key));
      drawing.set(key, job);
    }
    png = await job;
  }
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300' } });
}
// POST, three uses:
//  { action: 'preview', main?, cutout?, variant?, style? }: make a banner to look at (Make banner / Try another
//    design). Saved as a candidate, NOT as the cover: { key, url, source }. May spend a small AI call
//    (art direction) and an image; the AI parts are skipped in Testing mode and while AI work is paused.
//  { action: 'use', key }: the person picked that banner; it becomes the cover the post carries.
//  { action: 'text', white, gold?, byline?, design }: the house design redrawn with these exact words (no AI).
//  { action: 'edited', image: data URL }: a banner edited in the browser's picture editor (no AI).
//    Both return a preview { key, url }, kept with 'use' like any other.
//  no body: make a new photo cover and use it right away ("New photo cover", as before).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = toId((await params).id);
  const body: any = await req.json().catch(() => ({}));
  const draft = await prisma.drafts.findUnique({ where: { id }, select: { id: true, title: true, author: true, featured_image_path: true, wp_post_url: true, keyword: { select: { keyword: true } } } });
  if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
  const { bannerCandidate, checkCandidate } = await import('@/lib/coverPhoto');
  if (body?.action === 'preview') {
    const row = await prisma.blog_schedule.findFirst({ where: { draft_id: id }, select: { author: true } });
    const title = draft.title || draft.keyword?.keyword || 'Untitled';
    try {
      const c = await bannerCandidate({ title, topic: `${title} ${draft.keyword?.keyword || ''}`.trim(), author: row?.author || draft.author || null, main: body.main, cutout: body.cutout, variant: body.variant, style: body.style, feedback: body.feedback, draftId: id }, id);
      return NextResponse.json({ ok: true, key: c.key, url: `/api/uploads/${c.key}`, source: c.source, main: c.main, cutout: c.cutout, applied: c.applied, ignored: c.ignored, style: c.style });
    } catch (e: any) {
      return NextResponse.json({ error: `The banner could not be made: ${String(e?.message || e).slice(0, 200)}` }, { status: 500 });
    }
  }
  // Edited by hand (no AI): the house design with typed words, or any banner edited in the browser.
  // Saved as a preview; "use" keeps it. A blog already on the website keeps its banner here.
  if (body?.action === 'text' || body?.action === 'edited') {
    if (draft.wp_post_url) return NextResponse.json({ error: 'This blog is already on the website: its banner is not changed here.' }, { status: 409 });
    const { bannerTextFrom, textBanner, editedBanner } = await import('@/lib/bannerEdit');
    try {
      let key: string;
      if (body.action === 'text') {
        const t = bannerTextFrom(body);
        if ('error' in t) return NextResponse.json({ error: t.error }, { status: 400 });
        key = await textBanner(id, t);
      } else {
        const r = await editedBanner(id, body.image);
        if (typeof r !== 'string') return NextResponse.json({ error: r.error }, { status: 400 });
        key = r;
      }
      return NextResponse.json({ ok: true, key, url: `/api/uploads/${key}` });
    } catch (e: any) {
      return NextResponse.json({ error: `The banner could not be made: ${String(e?.message || e).slice(0, 200)}` }, { status: 500 });
    }
  }
  if (body?.action === 'use') {
    const key = await checkCandidate(body.key);
    if (!key) return NextResponse.json({ error: 'That banner was not found. Make it again.' }, { status: 400 });
    await prisma.drafts.update({ where: { id }, data: { featured_image_path: key, updated_at: sqlNow() } });
    const how = /-edit-/.test(key) ? 'banner edited by hand' : 'banner chosen from the preview';
    await activity.log('draft.creative_uploaded', { entityType: 'draft', entityId: id, details: `"${draft.title}" (${how})`, actor: await getActor() });
    return NextResponse.json({ ok: true, key });
  }
  // "New photo cover" (shared with the assistant's draft_new_cover, lib/draftActions.ts).
  const r = await newPhotoCover(id);
  return NextResponse.json(r.body, { status: r.status });
}
export { methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
