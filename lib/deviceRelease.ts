import fs from 'node:fs';
import path from 'node:path';

// The laptop update channel. build-signed-release.ps1 -Publish (on the build PC, which holds the
// company code-signing certificate) copies the signed setup and runtime scripts into
// device/release/published/ with a manifest.json listing each file's SHA-256. After that folder is
// pushed and deployed, each laptop's training launcher reads the manifest from /api/seb/device-release,
// downloads a newer version, and installs it ONLY if every file matches its SHA-256 here AND carries a
// valid signature from the pinned company certificate. This server never signs anything: a file that
// was not signed on the build PC is refused by the laptop.

export const PUBLISHED_DIR = path.join(process.cwd(), 'device', 'release', 'published');

export type ReleaseFile = { name: string; sha256: string; size: number };
export type ReleaseManifest = { version: string; published: string; files: ReleaseFile[]; notes?: string };

// File names the laptop may download: plain names only (no folders, no "..").
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
// Versions are year.month.day.build (each a whole number), e.g. 2026.12.2.1.
const VERSION = /^\d{4}\.\d{1,2}\.\d{1,2}\.\d{1,3}$/;
const SHA256 = /^[0-9A-F]{64}$/;

export function parseManifest(raw: unknown): ReleaseManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const version = String(m.version || '');
  if (!VERSION.test(version)) return null;
  if (!Array.isArray(m.files) || !m.files.length) return null;
  const files: ReleaseFile[] = [];
  for (const f of m.files as Record<string, unknown>[]) {
    const name = String(f?.name || '');
    const sha256 = String(f?.sha256 || '').toUpperCase();
    const size = Number(f?.size);
    if (!SAFE_NAME.test(name) || name.includes('..') || !SHA256.test(sha256) || !Number.isSafeInteger(size) || size <= 0) return null;
    files.push({ name, sha256, size });
  }
  return { version, published: String(m.published || ''), files, notes: m.notes ? String(m.notes).slice(0, 500) : undefined };
}

// The published manifest, or null when nothing is published (or it is malformed).
export function readManifest(dir = PUBLISHED_DIR): ReleaseManifest | null {
  try {
    const text = fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^﻿/, '');
    return parseManifest(JSON.parse(text));
  } catch {
    return null;
  }
}

// One published file by name: only a name listed in the manifest, read from the published folder.
export function readReleaseFile(name: string, dir = PUBLISHED_DIR): Buffer | null {
  const manifest = readManifest(dir);
  if (!manifest || !SAFE_NAME.test(name) || name.includes('..')) return null;
  if (!manifest.files.some((f) => f.name === name)) return null;
  try {
    return fs.readFileSync(path.join(dir, name));
  } catch {
    return null;
  }
}

// a > b for two year.month.day.build versions.
export function isNewerVersion(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}
