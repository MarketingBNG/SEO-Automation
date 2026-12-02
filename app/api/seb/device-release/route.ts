import { NextRequest, NextResponse } from 'next/server';
import { readManifest, readReleaseFile } from '@/lib/deviceRelease';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public (no sign-in; laptops call it from the training launcher). Holds no secrets: the files are the
// signed setup and runtime scripts, and each laptop accepts them only if their SHA-256 matches the
// manifest AND they are signed by the pinned company certificate (see lib/deviceRelease.ts).
//   GET /api/seb/device-release              -> { version, published, files: [{ name, sha256, size }] }
//                                               or { version: null } when nothing is published
//   GET /api/seb/device-release?file=<name>  -> that file's bytes (only names listed in the manifest)
export function GET(req: NextRequest) {
  const name = req.nextUrl.searchParams.get('file');
  if (!name) {
    const manifest = readManifest();
    return NextResponse.json(manifest || { version: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const bytes = readReleaseFile(name);
  if (!bytes) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
