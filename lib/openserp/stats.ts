// Usage report: which IPs the searches leave from, how many searches and keywords ran today, caps, pauses, queue.
// "IPs in use" counts what Google can see: public addresses only. With no proxy that is one (this network's address).
import { usage } from './guard';
import { history, readKeywords } from './tracker';
import { status as queueStatus } from './queue';
import { googleAllowed, proxyFor } from './client';

let ipCache: { at: number; ip: string | null } | null = null;
async function publicIp(): Promise<string | null> {
  if (ipCache && Date.now() - ipCache.at < 3600000) return ipCache.ip;
  const ip = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000) }).then((r) => r.text()).then((t) => t.trim()).catch(() => null);
  ipCache = { at: Date.now(), ip };
  return ip;
}

export async function getStats() {
  const day = new Date().toISOString().slice(0, 10);
  const regions = Object.fromEntries(
    await Promise.all(
      (['US', 'IN'] as const).map(async (r) => {
        try {
          await proxyFor(r);
          return [r, 'proxy (address hidden)'];
        } catch {
          return [r, 'direct (this network)'];
        }
      })
    )
  );
  const u = (await usage()) as Record<string, { usedToday: number; cap: number; pausedUntil: string | null }>;
  const rows = history().filter((r) => r.date === day);
  const kws = readKeywords();
  return {
    date: day,
    ips: {
      // Direct: the address of the machine that runs this app (OpenSerp itself may leave from another host or container network).
      mode: (Object.values(regions) as string[]).some((v) => v.startsWith('proxy')) ? 'proxy' : 'direct',
      regions,
      inUse: 1 + (Object.values(regions) as string[]).filter((v) => v.startsWith('proxy')).length,
      address: await publicIp(),
      note: 'One public egress address. Internal addresses are not counted: search engines only see the public one.',
    },
    searchesToday: Object.fromEntries(Object.entries(u).map(([e, x]) => [e, { used: x.usedToday, cap: x.cap, paused: x.pausedUntil, off: e === 'google' && !googleAllowed() }])),
    searchesTodayTotal: Object.values(u).reduce((s, x) => s + x.usedToday, 0),
    keywords: {
      tracked: kws.keywords.length,
      rankChecksToday: rows.length,
      distinctKeywordsCheckedToday: new Set(rows.map((r) => r.keyword)).size,
      rankErrorsToday: rows.filter((r) => r.error).length,
    },
    queue: queueStatus(),
  };
}
