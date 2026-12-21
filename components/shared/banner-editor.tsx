'use client';

// Banner editing by hand in Drafts & Review: no AI, no credits.
//  - "Edit text": the house design redrawn with the exact white words, gold words, byline and
//    background a person types (server: lib/bannerEdit.ts textBanner).
//  - "Edit picture": any banner (Social dashboard, photo, uploaded, house design) edited in the
//    browser: a box covers old text (its colour can be picked from the banner), new text is placed on
//    top, both moved by dragging and resized from the corner. The result is sent as a picture.
// "Save as banner" makes the edit the draft's banner. The publish checklist's "Banner checked" tick
// is undone by a new banner, so a person checks it before it goes live.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Loader2, Pipette, Plus, Square, Trash2, Type, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const W = 1200;
const H = 630;
const GOLD = '#E8B04B';
// The house design's backgrounds (lib/cover.ts PALETTES, same order).
const DESIGNS: { name: string; from: string; to: string }[] = [
  { name: 'Navy', from: '#16244F', to: '#0A1330' },
  { name: 'Teal', from: '#123B4A', to: '#071E27' },
  { name: 'Wine', from: '#3A1C2E', to: '#1A0B16' },
  { name: 'Graphite', from: '#25282F', to: '#101216' },
  { name: 'Green', from: '#1F3A2C', to: '#0B1A12' },
];

export type BannerTextAsk = { white: string; gold: string; byline: string; design: number };
type Made = { key: string; url: string };

type Layer =
  | { id: number; kind: 'box'; x: number; y: number; w: number; h: number; color: string }
  | { id: number; kind: 'text'; x: number; y: number; w: number; h: number; text: string; color: string; size: number; bold: boolean };

const HANDLE = 22; // the resize corner, in banner pixels

// Text wrapped to the layer's width; returns the lines.
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

const fontOf = (l: { size: number; bold: boolean }) => `${l.bold ? 800 : 400} ${l.size}px "Schibsted Grotesk", Arial, sans-serif`;

function draw(ctx: CanvasRenderingContext2D, base: HTMLImageElement | null, layers: Layer[], selected: number | null) {
  ctx.clearRect(0, 0, W, H);
  if (base) ctx.drawImage(base, 0, 0, W, H);
  for (const l of layers) {
    if (l.kind === 'box') {
      ctx.fillStyle = l.color;
      ctx.fillRect(l.x, l.y, l.w, l.h);
    } else {
      ctx.font = fontOf(l);
      ctx.fillStyle = l.color;
      ctx.textBaseline = 'top';
      const lh = Math.round(l.size * 1.15);
      wrap(ctx, l.text, l.w).forEach((line, i) => ctx.fillText(line, l.x, l.y + i * lh));
    }
  }
  const s = layers.find((l) => l.id === selected);
  if (s) {
    ctx.save();
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 6]);
    ctx.strokeRect(s.x, s.y, s.w, s.h);
    ctx.setLineDash([]);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(s.x + s.w - HANDLE / 2, s.y + s.h - HANDLE / 2, HANDLE, HANDLE);
    ctx.restore();
  }
}

// A text layer's height follows its lines, so the frame fits the words.
function fitText(ctx: CanvasRenderingContext2D, l: Layer): Layer {
  if (l.kind !== 'text') return l;
  ctx.font = fontOf(l);
  const lines = wrap(ctx, l.text || ' ', l.w).length;
  return { ...l, h: Math.max(l.size, lines * Math.round(l.size * 1.15)) };
}

export function BannerEditor({
  currentUrl,
  defaults,
  disabled,
  makeText,
  saveEdited,
  choose,
}: {
  currentUrl: string;
  defaults: BannerTextAsk;
  disabled?: boolean;
  makeText: (t: BannerTextAsk) => Promise<Made>;
  saveEdited: (dataUrl: string) => Promise<Made>;
  choose: (key: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'text' | 'picture'>('text');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  // ---- Edit text ----
  const [t, setT] = useState<BannerTextAsk>(defaults);
  const [preview, setPreview] = useState<Made | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNote('');
    try {
      await fn();
    } catch (e: any) {
      setNote('Error: ' + (e?.message || e));
    } finally {
      setBusy(false);
    }
  }
  const previewText = () => run(async () => setPreview(await makeText(t)));
  const saveText = () =>
    run(async () => {
      const made = await makeText(t);
      await choose(made.key);
      setPreview(null);
      setNote('Saved as the banner. Check it, then tick "Banner checked" in the publish checklist.');
    });

  // ---- Edit picture ----
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [base, setBase] = useState<HTMLImageElement | null>(null);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [history, setHistory] = useState<Layer[][]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);
  const drag = useRef<{ id: number; mode: 'move' | 'resize'; dx: number; dy: number; before: Layer[] } | null>(null);
  const nextId = useRef(1);

  // The banner font, so typed text matches the banner's own words.
  useEffect(() => {
    if (!open || tab !== 'picture' || fontsReady) return;
    const faces = [new FontFace('Schibsted Grotesk', 'url(/fonts/Schibsted-800.ttf)', { weight: '800' }), new FontFace('Schibsted Grotesk', 'url(/fonts/Schibsted-400.ttf)', { weight: '400' })];
    Promise.all(faces.map((f) => f.load().then((ok) => document.fonts.add(ok))))
      .catch(() => {})
      .finally(() => setFontsReady(true));
  }, [open, tab, fontsReady]);

  // The banner on show now is the picture being edited (loaded again when the banner changes).
  useEffect(() => {
    if (!open || tab !== 'picture') return;
    const img = new Image();
    img.onload = () => setBase(img);
    img.onerror = () => setNote('Error: the banner picture could not be loaded.');
    img.src = currentUrl;
  }, [open, tab, currentUrl]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (ctx) draw(ctx, base, layers, selected);
  }, [base, layers, selected, fontsReady]);

  const sel = layers.find((l) => l.id === selected) || null;
  const commit = (next: Layer[], before = layers) => {
    setHistory((h) => [...h.slice(-30), before]);
    setLayers(next);
  };
  const ctx2d = () => canvas.current!.getContext('2d')!;
  const update = (patch: Partial<Layer>) => {
    if (!sel) return;
    commit(layers.map((l) => (l.id === sel.id ? fitText(ctx2d(), { ...l, ...patch } as Layer) : l)));
  };
  const addText = () => {
    const l = fitText(ctx2d(), { id: nextId.current++, kind: 'text', x: 66, y: 220, w: 640, h: 80, text: 'Your text', color: '#FFFFFF', size: 64, bold: true });
    commit([...layers, l]);
    setSelected(l.id);
  };
  const addBox = () => {
    const l: Layer = { id: nextId.current++, kind: 'box', x: 50, y: 160, w: 680, h: 300, color: '#0B1430' };
    commit([...layers, l]);
    setSelected(l.id);
  };
  const remove = () => {
    if (!sel) return;
    commit(layers.filter((l) => l.id !== sel.id));
    setSelected(null);
  };
  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory(history.slice(0, -1));
    setLayers(prev);
  };
  const reset = () => {
    if (layers.length) commit([]);
    setSelected(null);
  };

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = point(e);
    if (picking) {
      // The colour of the banner at that spot (with nothing drawn over it), for a box that blends in.
      const ctx = ctx2d();
      draw(ctx, base, [], null);
      // The middle value of a small area, so a thin grid line or edge under the click is ignored.
      const R = 12;
      const x0 = Math.max(0, Math.min(W - 2 * R, Math.round(p.x) - R));
      const y0 = Math.max(0, Math.min(H - 2 * R, Math.round(p.y) - R));
      const px = ctx.getImageData(x0, y0, 2 * R, 2 * R).data;
      const ch: number[][] = [[], [], []];
      for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) ch[k].push(px[i + k]);
      const [r, g, b] = ch.map((v) => v.sort((a, z) => a - z)[v.length >> 1]);
      draw(ctx, base, layers, selected);
      setPicking(false);
      update({ color: `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}` });
      return;
    }
    const hit = [...layers].reverse().find((l) => p.x >= l.x - HANDLE / 2 && p.x <= l.x + l.w + HANDLE / 2 && p.y >= l.y - HANDLE / 2 && p.y <= l.y + l.h + HANDLE / 2);
    if (!hit) return setSelected(null);
    setSelected(hit.id);
    const onCorner = Math.abs(p.x - (hit.x + hit.w)) <= HANDLE && Math.abs(p.y - (hit.y + hit.h)) <= HANDLE;
    drag.current = { id: hit.id, mode: onCorner ? 'resize' : 'move', dx: p.x - hit.x, dy: p.y - hit.y, before: layers };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    setLayers((ls) =>
      ls.map((l) => {
        if (l.id !== d.id) return l;
        if (d.mode === 'move') return { ...l, x: Math.round(Math.min(W - 20, Math.max(-l.w + 20, p.x - d.dx))), y: Math.round(Math.min(H - 20, Math.max(-l.h + 20, p.y - d.dy))) };
        const next = { ...l, w: Math.round(Math.max(40, p.x - l.x)), h: Math.round(Math.max(20, p.y - l.y)) } as Layer;
        return fitText(ctx2d(), next);
      })
    );
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d) setHistory((h) => [...h.slice(-30), d.before]);
  };

  const savePicture = () =>
    run(async () => {
      if (!base) throw new Error('The banner picture is still loading.');
      const ctx = ctx2d();
      draw(ctx, base, layers, null); // no selection frame in the saved picture
      const dataUrl = canvas.current!.toDataURL('image/jpeg', 0.92);
      draw(ctx, base, layers, selected);
      const made = await saveEdited(dataUrl);
      await choose(made.key);
      setLayers([]);
      setHistory([]);
      setSelected(null);
      setNote('Saved as the banner. Check it, then tick "Banner checked" in the publish checklist.');
    });

  if (!open) {
    return (
      <Button
        variant="outline"
        disabled={disabled}
        onClick={() => {
          // Each opening starts from the blog's current title and author.
          setT(defaults);
          setPreview(null);
          setOpen(true);
        }}
      >
        <Type />
        Edit banner
      </Button>
    );
  }

  return (
    <div className="mt-2 space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={tab === 'text' ? 'default' : 'outline'} onClick={() => setTab('text')}>
          Edit text
        </Button>
        <Button size="sm" variant={tab === 'picture' ? 'default' : 'outline'} onClick={() => setTab('picture')}>
          Edit picture
        </Button>
        <span className="text-xs text-muted-foreground">No AI: your changes only.</span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(false)}>
          Close
        </Button>
      </div>

      {tab === 'text' ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">The house banner (title, gold words, author) drawn again with your words. For a photo or Social Media banner, use Edit picture.</p>
          <label className="block text-sm">
            White words (first line)
            <Input value={t.white} maxLength={90} onChange={(e) => setT({ ...t, white: e.target.value })} />
          </label>
          <label className="block text-sm">
            Gold words (second line, may be empty)
            <Input value={t.gold} maxLength={90} onChange={(e) => setT({ ...t, gold: e.target.value })} />
          </label>
          <label className="block text-sm">
            Byline (&quot;By ...&quot; under the title, may be empty)
            <Input value={t.byline} maxLength={60} onChange={(e) => setT({ ...t, byline: e.target.value })} />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            Background:
            {DESIGNS.map((d, i) => (
              <button
                key={d.name}
                type="button"
                title={d.name}
                aria-label={`${d.name} background`}
                aria-pressed={t.design === i}
                onClick={() => setT({ ...t, design: i })}
                className={`size-8 rounded border-2 ${t.design === i ? 'border-sky-400' : 'border-transparent'}`}
                style={{ background: `linear-gradient(135deg, ${d.from}, ${d.to})` }}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy || disabled || !t.white.trim()} onClick={previewText}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              Preview
            </Button>
            <Button disabled={busy || disabled || !t.white.trim()} onClick={saveText}>
              Save as banner
            </Button>
          </div>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.url} alt="Edited banner preview" className="max-h-72 max-w-full rounded-lg border object-contain" />
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Works on any banner. To change words: add a box over the old text (Pick colour, then click the banner next to the text, so the box matches), then add your text on top. Drag to move, drag the blue corner to resize.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={addBox} disabled={!base}>
              <Square />
              Box to cover text
            </Button>
            <Button size="sm" variant="outline" onClick={addText} disabled={!base}>
              <Plus />
              Text
            </Button>
            <Button size="sm" variant="outline" onClick={undo} disabled={!history.length}>
              <Undo2 />
              Undo
            </Button>
            <Button size="sm" variant="outline" onClick={reset} disabled={!layers.length}>
              Start again
            </Button>
          </div>
          <canvas
            ref={canvas}
            width={W}
            height={H}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            className={`w-full max-w-3xl touch-none rounded-lg border ${picking ? 'cursor-crosshair' : 'cursor-move'}`}
            aria-label="Banner being edited"
          />
          {sel && (
            <div className="flex flex-wrap items-end gap-2 rounded-md bg-muted/40 p-2 text-sm">
              {sel.kind === 'text' && (
                <label className="block min-w-60 flex-1">
                  Text
                  <Textarea rows={2} value={sel.text} maxLength={200} onChange={(e) => update({ text: e.target.value })} />
                </label>
              )}
              <label className="block">
                Colour
                <input type="color" value={sel.color} onChange={(e) => update({ color: e.target.value })} className="block h-9 w-14 cursor-pointer rounded border" />
              </label>
              {sel.kind === 'text' && (
                <>
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" onClick={() => update({ color: '#FFFFFF' })}>
                      White
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => update({ color: GOLD })}>
                      Gold
                    </Button>
                  </div>
                  <label className="block w-24">
                    Size
                    <Input type="number" min={16} max={160} value={sel.size} onChange={(e) => update({ size: Math.min(160, Math.max(16, Number(e.target.value) || 16)) })} />
                  </label>
                  <label className="flex items-center gap-1 pb-2">
                    <input type="checkbox" checked={sel.bold} onChange={(e) => update({ bold: e.target.checked })} />
                    Bold
                  </label>
                </>
              )}
              {sel.kind === 'box' && (
                <Button size="sm" variant={picking ? 'default' : 'outline'} onClick={() => setPicking(!picking)}>
                  <Pipette />
                  {picking ? 'Click the banner…' : 'Pick colour from banner'}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={remove}>
                <Trash2 />
                Remove
              </Button>
            </div>
          )}
          <Button disabled={busy || disabled || !base || !layers.length} onClick={savePicture}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            Save as banner
          </Button>
        </div>
      )}
      {note && <p className={`text-sm ${note.startsWith('Error') ? 'text-destructive' : 'text-muted-foreground'}`}>{note}</p>}
    </div>
  );
}
