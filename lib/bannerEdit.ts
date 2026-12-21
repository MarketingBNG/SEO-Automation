// Banner editing in Drafts & Review, by hand: no AI, no API calls, no credits.
//  - Text editor: the house design (lib/cover.ts makeCover) redrawn with the exact white words, gold
//    words, byline and background a person typed.
//  - Picture editor: any banner (Social dashboard, photo, uploaded) edited in the browser (old text
//    covered with a box, new text placed on it) and sent here as a picture.
// Both are saved as a preview candidate (lib/coverPhoto.ts); the person then keeps it with "use",
// which makes it the draft's banner. A new banner file undoes the "Banner checked" tick of the publish
// checklist (lib/publishChecklist.ts), so a person checks the edited banner before it goes live.
import sharp from 'sharp';
import { makeCover, COVER_DESIGNS } from './cover';
import { saveFile } from './storage';
import { CANDIDATE_PREFIX } from './bannerOptions';

const W = 1200;
const H = 630;
// An edited banner from the browser (a 1200x630 PNG or JPEG) is well under this.
export const MAX_EDITED_BYTES = 8 * 1024 * 1024;

const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export type BannerText = { white: string; gold: string; byline: string; design: number };

// What the text editor sends, checked: the white words are needed; gold words and byline may be empty.
export function bannerTextFrom(body: Record<string, unknown> | null | undefined): BannerText | { error: string } {
  const white = clean(body?.white, 90);
  const gold = clean(body?.gold, 90);
  const byline = clean(body?.byline, 60);
  const design = Math.floor(Number(body?.design) || 0);
  if (!white) return { error: 'Type the white words of the banner title.' };
  if (`${white} ${gold}`.length > 140) return { error: 'The banner title is too long: keep the white and gold words under 140 letters together.' };
  if (design < 0 || design >= COVER_DESIGNS) return { error: 'Pick one of the background designs.' };
  return { white, gold, byline, design };
}

const candidateKey = (scope: number, ext: 'png' | 'jpg') => `${CANDIDATE_PREFIX}${scope}-edit-${Date.now()}.${ext}`;

// The house design with the typed words: saved as a preview candidate.
export async function textBanner(draftId: number, t: BannerText): Promise<string> {
  const title = `${t.white} ${t.gold}`.trim();
  const png = await makeCover(title, t.byline || null, t.design, undefined, { white: t.white, gold: t.gold });
  return saveFile(candidateKey(draftId, 'png'), png, 'image/png');
}

// A banner edited in the browser (data URL or base64). Only a real PNG or JPEG picture is accepted;
// it is re-encoded here at 1200x630, so nothing but the picture itself is stored.
export async function editedBanner(draftId: number, image: unknown): Promise<string | { error: string }> {
  const raw = String(image || '');
  const m = raw.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return { error: 'The edited banner did not arrive as a picture. Try Save again.' };
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length || bytes.length > MAX_EDITED_BYTES) return { error: 'The edited banner is too large to save.' };
  let meta;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    return { error: 'The edited banner is not a picture that can be read.' };
  }
  if (!meta.width || !meta.height || (meta.format !== 'png' && meta.format !== 'jpeg')) return { error: 'The edited banner is not a PNG or JPEG picture.' };
  const jpg = await sharp(bytes).resize(W, H, { fit: 'cover' }).flatten({ background: '#0B1430' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  return saveFile(candidateKey(draftId, 'jpg'), jpg, 'image/jpeg');
}
