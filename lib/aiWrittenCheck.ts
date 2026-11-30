// Whether a typed training answer looks AI-written, for the admin's review only (never shown to the
// person). No database or AI calls here, so it can be tested on its own.
export type AiCheck = { level: 'likely' | 'possible' | 'unlikely'; why: string };

// How the answer was produced (from the page's typing stats): pasted in, or far fewer keystrokes than
// characters, means it did not come from typing. Combined with the AI's reading of the text; the
// stronger of the two is kept. Returns null when there is nothing to judge.
export function aiCheckFor(text: string, stats: { keystrokes?: number; pastes?: number } | undefined, fromText?: AiCheck): AiCheck | null {
  const len = text.trim().length;
  if (!len) return null;
  const reasons: string[] = [];
  let level: AiCheck['level'] = 'unlikely';
  const keys = Number(stats?.keystrokes || 0);
  const pastes = Number(stats?.pastes || 0);
  if (stats && pastes > 0) { level = 'likely'; reasons.push(`pasted in (${pastes} paste${pastes > 1 ? 's' : ''})`); }
  else if (stats && len >= 60 && keys < len * 0.5) { level = 'likely'; reasons.push(`${len} characters but only ${keys} keystrokes`); }
  const rank = { unlikely: 0, possible: 1, likely: 2 } as const;
  if (fromText && rank[fromText.level] > 0) {
    if (rank[fromText.level] > rank[level]) level = fromText.level;
    if (fromText.why) reasons.push(`text: ${fromText.why}`);
  }
  if (level === 'unlikely' && !reasons.length) return { level, why: stats ? 'typed normally' : 'no typing data' };
  return { level, why: reasons.join('; ').slice(0, 300) };
}
