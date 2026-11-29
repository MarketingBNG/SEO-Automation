// Some servers' own DNS cannot resolve certain hosts. Seen on our server: the network filters plain
// DNS (port 53) for tracking/analytics domains (www.clarity.ms, www.google-analytics.com answer "not
// found" even from 1.1.1.1), while DNS-over-HTTPS still answers. This keeps the system lookup first
// and, only when it fails with "not found" or a temporary error, asks public resolvers and then DNS
// over HTTPS (Cloudflare, then Google). Every outgoing
// connection made by Node (fetch included) uses dns.lookup, so one wrapper covers all of them.
import dns from 'node:dns';
import https from 'node:https';

const FALLBACK = (process.env.DNS_FALLBACK_SERVERS || '1.1.1.1,8.8.8.8').split(',').map((s) => s.trim()).filter(Boolean);
const RETRY_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ESERVFAIL', 'ETIMEOUT']);

export function installDnsFallback() {
  const g = globalThis as any;
  if (g.__dnsFallbackInstalled || !FALLBACK.length) return;
  g.__dnsFallbackInstalled = true;
  const original = dns.lookup.bind(dns);
  const resolver = new dns.Resolver({ timeout: 5000, tries: 2 });
  resolver.setServers(FALLBACK);

  // DNS over HTTPS: the resolver's own host is looked up with the ORIGINAL lookup (no recursion).
  const dohGet = (url: string) => new Promise<any>((ok) => {
    const req = https.get(url, { headers: { accept: 'application/dns-json' }, timeout: 5000, lookup: original as any }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => { try { ok(JSON.parse(body)); } catch { ok(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => ok(null));
  });
  const doh = async (hostname: string, v6: boolean): Promise<string[]> => {
    const type = v6 ? 28 : 1;
    for (const base of ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']) {
      const j = await dohGet(`${base}?name=${encodeURIComponent(hostname)}&type=${type}`);
      const ips = (j?.Answer || []).filter((a: any) => a?.type === type && typeof a.data === 'string').map((a: any) => a.data);
      if (ips.length) return ips;
    }
    return [];
  };

  const patched: any = (hostname: string, options: any, callback?: any) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? {} : typeof options === 'number' ? { family: options } : options || {};
    original(hostname, opts, (err: any, address: any, family: any) => {
      if (!err || !RETRY_CODES.has(err.code) || !hostname || hostname === 'localhost') return cb(err, address, family);
      const want6 = opts.family === 6;
      const resolve = (v6: boolean) => new Promise<string[]>((ok) => { const done = (e: any, a: string[]) => ok(e ? [] : a); if (v6) resolver.resolve6(hostname, done); else resolver.resolve4(hostname, done); });
      (async () => {
        let list = await resolve(want6);
        let fam = want6 ? 6 : 4;
        if (!list.length) { list = await doh(hostname, want6); }
        if (!list.length && !opts.family) { list = await resolve(true); fam = 6; }
        if (!list.length && !opts.family) { list = await doh(hostname, true); fam = 6; }
        if (!list.length) return cb(err, address, family);
        if (opts.all) return cb(null, list.map((a) => ({ address: a, family: fam })));
        cb(null, list[0], fam);
      })().catch(() => cb(err, address, family));
    });
  };
  // Keep util.promisify(dns.lookup) working.
  patched[Symbol.for('nodejs.util.promisify.custom')] = (hostname: string, options: any = {}) =>
    new Promise((ok, fail) => patched(hostname, options, (e: any, address: any, family: any) => (e ? fail(e) : ok(options?.all ? address : { address, family }))));
  (dns as any).lookup = patched;
}
