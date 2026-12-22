// SEO Lab: a read-only copy of lib/agentMemory.ts recall. Production's recall counts each use
// (agent_memories.uses) and saves the day's snapshot in settings; the lab writes nothing, so this reads
// today's saved snapshot when production already made one, and otherwise builds the same text
// (same order, same limit, same wording) without counting or saving anything.
import prisma from '@/lib/prisma';
import * as settings from '@/lib/settings';

type Opts = { also?: string[]; limit?: number; kinds?: string[] };

export async function recallReadOnly(agent: string, opts: Opts = {}): Promise<string> {
  const day = new Date().toISOString().slice(0, 10);
  const key = `memory_snapshot:${agent}:${(opts.also || []).join(',')}:${opts.limit || 25}:${(opts.kinds || []).join(',')}`;
  const saved = JSON.parse((await settings.get(key).catch(() => null)) || 'null');
  if (saved?.day === day) return String(saved.text || '');
  const { also = [], limit = 25, kinds } = opts;
  const rows: any[] = await prisma.agent_memories
    .findMany({ where: { agent: { in: [agent, ...also] }, status: 'active', ...(kinds ? { kind: { in: kinds } } : {}) }, orderBy: [{ strength: 'desc' }, { last_seen_at: 'desc' }], take: 200 })
    .catch(() => []);
  const rank = (k: string) => (k === 'mistake' ? 0 : k === 'preference' ? 1 : k === 'lesson' ? 2 : 3);
  const picked = rows.sort((a, b) => rank(a.kind) - rank(b.kind) || b.strength - a.strength || String(b.last_seen_at).localeCompare(String(a.last_seen_at))).slice(0, limit);
  if (!picked.length) return '';
  const line = (p: any) => `- [${p.kind}${p.strength > 1 ? `, seen ${p.strength}x` : ''}] ${p.body}`;
  return `MEMORY (what this team has learned from past work; follow it, and never repeat a past mistake):\n${picked.map(line).join('\n')}`;
}
