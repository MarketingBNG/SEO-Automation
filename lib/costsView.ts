/**
 * Costs and the names of the paid tools behind the dashboard are for admins only. This file is safe in
 * the browser too: it only reads the person's role.
 */
const VENDOR = /\b(Adobe Firefly|Firefly|Higgsfield|Eleven ?Labs|Anthropic|Claude Code|Claude|Opus[\w .-]*|Sonnet[\w .-]*|Haiku[\w .-]*|OpenAI|gpt-image[\w.-]*|ChatGPT|Meshy|Placid|Plainly|Creatomate|Gemini|Grok|xAI|Recraft[\w .-]*?(?=[,)·]|$)|Soul V2|Kling[\w .-]*|Seedance[\w .-]*|Veo[\w .-]*|Unsplash|SerpHouse|SE Ranking|Surfer)\b/gi;

/** An admin: the only people who see what the dashboard spends and which paid tools it uses. */
export function seesCosts(u: { role?: string; owner?: boolean } | null | undefined) {
  return !!u && (u.owner === true || u.role === 'admin');
}

/** Text for someone who is not an admin: tool names become "the AI tool", key names and dollar amounts are left out. */
export function hideVendors(s: string): string;
export function hideVendors(s: string | null): string | null;
export function hideVendors(s: string | null) {
  if (!s) return s;
  return s
    .replace(/\b[A-Z][A-Z0-9_]*_(API_)?(KEY|TOKEN|SECRET|ID)\b/g, 'a key')
    .replace(/(?:US)?\$\s?\d[\d,]*(?:\.\d+)?|₹\s?\d[\d,]*(?:\.\d+)?|Rs\.?\s?\d[\d,]*/g, '(amount)')
    .replace(VENDOR, 'the AI tool')
    .replace(/the AI tool(?:[ ,/+]+(?:and |or )?the AI tool)+/g, 'the AI tools')
    .replace(/^the AI/, 'The AI');
}

