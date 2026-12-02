import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { parseManifest, readManifest, readReleaseFile, isNewerVersion } from '../lib/deviceRelease';
import { GET } from '../app/api/seb/device-release/route';

const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex').toUpperCase();
function tempRelease(files: Record<string, string>, manifest?: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uic-release-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  const m = manifest ?? {
    version: '2026.12.2.1',
    published: '2026-12-02T10:00:00Z',
    files: Object.entries(files).map(([name, body]) => ({ name, sha256: sha(body), size: Buffer.byteLength(body) })),
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  return dir;
}

test('device release: manifest is read and validated', () => {
  const dir = tempRelease({ 'USAIndiaCFO-Setup.ps1': 'setup', 'UIC-Launch.ps1': 'launch' });
  const m = readManifest(dir)!;
  assert.equal(m.version, '2026.12.2.1');
  assert.deepEqual(m.files.map((f) => f.name), ['USAIndiaCFO-Setup.ps1', 'UIC-Launch.ps1']);
  assert.equal(m.files[0].sha256, sha('setup'));
  // Malformed manifests are refused as a whole.
  assert.equal(parseManifest({ version: '1.0', files: [{ name: 'a.ps1', sha256: sha('a'), size: 1 }] }), null);
  assert.equal(parseManifest({ version: '2026.12.2.1', files: [] }), null);
  assert.equal(parseManifest({ version: '2026.12.2.1', files: [{ name: '../x.ps1', sha256: sha('a'), size: 1 }] }), null);
  assert.equal(parseManifest({ version: '2026.12.2.1', files: [{ name: 'a.ps1', sha256: 'abc', size: 1 }] }), null);
  assert.equal(parseManifest({ version: '2026.12.2.1', files: [{ name: 'a.ps1', sha256: sha('a'), size: 0 }] }), null);
  assert.equal(readManifest(fs.mkdtempSync(path.join(os.tmpdir(), 'uic-empty-'))), null);
});

test('device release: only files listed in the manifest are served, never a path', () => {
  const dir = tempRelease({ 'UIC-Launch.ps1': 'launch' });
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'not listed');
  assert.equal(readReleaseFile('UIC-Launch.ps1', dir)?.toString(), 'launch');
  assert.equal(readReleaseFile('secret.txt', dir), null);
  assert.equal(readReleaseFile('manifest.json', dir), null);
  assert.equal(readReleaseFile('../UIC-Launch.ps1', dir), null);
  assert.equal(readReleaseFile('..\\UIC-Launch.ps1', dir), null);
  assert.equal(readReleaseFile('/etc/passwd', dir), null);
});

test('device release: version comparison', () => {
  assert.equal(isNewerVersion('2026.12.2.2', '2026.12.2.1'), true);
  assert.equal(isNewerVersion('2026.12.10.1', '2026.12.9.5'), true);
  assert.equal(isNewerVersion('2027.1.1.1', '2026.12.31.9'), true);
  assert.equal(isNewerVersion('2026.12.2.1', '2026.12.2.1'), false);
  assert.equal(isNewerVersion('2026.12.1.9', '2026.12.2.1'), false);
});

test('device release route: nothing published -> { version: null }; unknown file -> 404', async () => {
  const res = GET(new NextRequest('https://dash.test/api/seb/device-release'));
  const j = await res.json();
  // The repository ships no release until the build PC publishes one.
  if (!fs.existsSync(path.join(process.cwd(), 'device', 'release', 'published', 'manifest.json'))) assert.deepEqual(j, { version: null });
  const missing = GET(new NextRequest('https://dash.test/api/seb/device-release?file=..%2F..%2Fpackage.json'));
  assert.equal(missing.status, 404);
});

// The setup script cannot run here (no PowerShell), so its release wiring is checked as text.
const setup = fs.readFileSync(path.join(process.cwd(), 'device', 'release', 'USAIndiaCFO-Setup.ps1'), 'utf8');
const one = (re: RegExp) => {
  const m = setup.match(re);
  assert.ok(m, `missing ${re}`);
  return m![1];
};

test('setup: release number, launcher number and Inno version agree; certificate pinned in both', () => {
  const release = one(/^\$releaseVersion = '([0-9.]+)'/m);
  assert.match(release, /^\d{4}\.\d{1,2}\.\d{1,2}\.\d{1,3}$/);
  assert.equal(one(/^\$launcherVersion = '([0-9.]+)'/m), release);
  assert.equal(one(/^\$pinnedThumbprint = '([0-9A-F]{40})'/m), one(/^\$companyCertThumbprint = '([0-9A-F]{40})'/m));
  const iss = fs.readFileSync(path.join(process.cwd(), 'device', 'release', 'USAIndiaCFO-Installer.iss'), 'utf8');
  assert.match(iss, new RegExp(`#define AppVersion "${release.replace(/\./g, '\\.')}"`));
  assert.match(fs.readFileSync(path.join(process.cwd(), '.gitattributes'), 'utf8'), /^device\/release\/published\/\*\* binary$/m);
});

test('setup: the launcher updates itself only from a verified, company-signed release', () => {
  const launcher = setup.slice(setup.indexOf("$launcherSource = @'"), setup.indexOf("$watcherSource = @'"));
  const update = launcher.slice(launcher.indexOf('function Invoke-SelfUpdate'), launcher.indexOf('function Exit-Launcher'));
  assert.match(update, /if \(-not \$Automatic\) \{ return \}/);
  assert.match(update, /Get-FileHash -LiteralPath \$dest -Algorithm SHA256/);
  assert.match(update, /Test-SignedByCompany \$dest/);
  assert.match(update, /-Mode Update/);
  assert.match(launcher, /SignerCertificate\.Thumbprint -eq \$pinnedThumbprint/);
  // Training first: the update runs only on the way out, never when the dashboard was unreachable.
  assert.match(launcher, /Exit-Launcher 2 -NoUpdate/);
  const gate = launcher.slice(launcher.indexOf('function Invoke-GateResult'), launcher.indexOf('$cred = Load-Cred'));
  assert.doesNotMatch(gate, /\bexit [0-9]/);
});

test('setup: Update mode verifies everything and registers the task before replacing files, and never stops a run', () => {
  assert.match(setup, /\[ValidateSet\('Check', 'Install', 'Update', 'Remove'\)\]/);
  const fn = setup.slice(setup.indexOf('function Update-Training'), setup.indexOf('function Repair-Bridge'));
  assert.doesNotMatch(fn, /Stop-ScheduledTask|Unregister-ScheduledTask/);
  const verify = fn.indexOf('Get-VerifiedScript $launcher');
  const register = fn.indexOf('Register-ScheduledTask -TaskName $sebTask -Xml $sebXml -Force');
  const copy = fn.indexOf('Install-RuntimeScript $launcher');
  assert.ok(verify > 0 && register > verify && copy > register, 'verify, then register, then copy');
  const verified = setup.slice(setup.indexOf('function Get-VerifiedScript'), setup.indexOf('function Install-RuntimeScript'));
  assert.match(verified, /SignerCertificate\.Thumbprint -ne \$companyCertThumbprint/);
  assert.match(verified, /An automatic update installs signed releases only/);
  const mode = setup.slice(setup.indexOf("if ($Mode -eq 'Update')"));
  assert.match(mode.slice(0, 400), /Update-Training -Unattended/);
});
