// A paid API's saved answer (lib/apiCache.ts cachedCall), read without ever making the call: null when nothing is
// saved within ttlHours. Same key as cachedCall, so it finds exactly what the prompt build saved. Read-only; the
// production cache module is not changed.
import { createHash } from 'node:crypto';
import * as settings from '@/lib/settings';

export async function savedApiAnswer<T>(name: string, args: unknown, ttlHours: number): Promise<T | null> {
  const key = `apicache:${name}:${createHash('sha256').update(JSON.stringify(args)).digest('hex').slice(0, 32)}`;
  try {
    const raw = await settings.get(key);
    if (!raw) return null;
    const { at, value } = JSON.parse(raw);
    return Date.now() - at < ttlHours * 3600000 ? (value as T) : null;
  } catch {
    return null;
  }
}

// SE Ranking keyword research as researchKeywords() saves it (lib/seranking.ts: source 'us', 24 h).
export const savedResearch = (type: 'related' | 'questions' | 'similar' | 'longtail', seed: string, limit: number) =>
  savedApiAnswer<any[]>('seranking-kw', { type, seed, source: 'us', limit }, 24);
