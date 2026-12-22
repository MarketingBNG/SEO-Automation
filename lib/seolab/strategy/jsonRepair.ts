// SEO Lab: reads the strategy JSON even when Claude's reply has a small syntax slip. Claude sometimes writes a
// quote inside a text without escaping it (the "Rental income" section), a raw line break inside a text, a
// comma before a closing bracket, or no comma between two objects. JSON.parse then fails on the whole plan,
// and the research (the costly call) is thrown away. Production's parseJson (lib/strategy/generate.ts) is left
// as it is; the lab tries it first and only runs this repair when it fails, so valid JSON is never changed.
import { parseJson } from '@/lib/strategy/generate';

const ws = (c: string | undefined) => c === ' ' || c === '\n' || c === '\r' || c === '\t';
const skipWs = (s: string, i: number) => {
  while (i < s.length && ws(s[i])) i++;
  return i;
};
// A JSON value starts at k: a string, object, array, number or true/false/null.
const valueAt = (s: string, k: number) => k < s.length && (/["{[\d-]/.test(s[k]) || /^(true|false|null)\b/.test(s.slice(k, k + 6)));

// One pass over the text: inside a string, a quote counts as the closing quote only when what follows it is
// JSON structure (a comma then a value, a colon then a value, a closing bracket, or a new line with a new
// value); any other quote is text and gets escaped. Raw control characters in a string are escaped, a comma
// right before ] or } is dropped, and a missing comma between two values on separate lines is added.
export function repairJsonText(src: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === '\\') {
        out += c + (src[i + 1] ?? '');
        i++;
        continue;
      }
      if (c === '"') {
        const j = skipWs(src, i + 1);
        const n = src[j];
        const gapHasNewline = /[\r\n]/.test(src.slice(i + 1, j));
        let closes = j >= src.length || n === ']' || n === '}';
        if (n === ',' || n === ':') {
          const k = skipWs(src, j + 1);
          closes = k >= src.length || valueAt(src, k) || src[k] === ']' || src[k] === '}';
        }
        if (!closes && gapHasNewline && (n === '"' || n === '{' || n === '[')) {
          out += '",'; // a new value on the next line: the comma between them was missing
          inStr = false;
          continue;
        }
        if (closes) {
          inStr = false;
          out += c;
        } else out += '\\"';
        continue;
      }
      if (c < ' ') {
        out += c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
        continue;
      }
      out += c;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    if (c === ',') {
      const j = skipWs(src, i + 1);
      if (src[j] === ']' || src[j] === '}') continue; // trailing comma
      out += c;
      continue;
    }
    out += c;
    if (c === '}' || c === ']') {
      const j = skipWs(src, i + 1);
      if (src[j] === '"' || src[j] === '{' || src[j] === '[') out += ','; // missing comma after an object or array
    }
  }
  return out;
}

// Production's parseJson first; when it fails, the same three places (between the markers, in a ```json fence,
// the outermost {...}) are repaired and read again. Throws production's error when nothing can be read.
export function parseLabJson(text: string): { value: any; repaired: boolean } {
  try {
    return { value: parseJson(text), repaired: false };
  } catch (first) {
    const tries: string[] = [];
    const m = text.match(/===JSON===([\s\S]*?)(?:===END===|$)/);
    if (m) tries.push(m[1]);
    const f = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (f) tries.push(f[1]);
    const a = text.indexOf('{');
    const b = text.lastIndexOf('}');
    if (a >= 0 && b > a) tries.push(text.slice(a, b + 1));
    for (const t of tries) {
      try {
        const v = JSON.parse(repairJsonText(t.trim().replace(/^```(?:json)?/, '').replace(/```$/, '').trim()));
        if (v && typeof v === 'object') return { value: v, repaired: true };
      } catch {}
    }
    throw first;
  }
}
