// Google's AI Overview text as the clone reads it, cleaned. Kept apart from adapters.ts (which needs the database)
// so the saved-snapshot path and the tests can use it on its own.

// Where the readable overview ends: the feedback row, the disclaimer and the sources panel that follow it.
const OVERVIEW_END = /AI responses may include mistakes|Learn more\s*Copied|Copied to clipboard|Failed to copy|Good response\s*Bad response|About this response|Show all\s*Show less|Dive deeper in AI Mode|A copy of this chat|Thanks for letting us know|Share a few details|For (legal|financial|medical) advice, consult/i;
// A source chip: a site name, maybe with a short label in brackets, then "+N" (more sources), often printed twice.
// A firm's suffix after a comma is part of its name: "Braj Aggarwal, CPA", "Golding & Golding, P.C.".
const SUFFIX = "(?:,\\s*(?:CPAs?|LLP|LLC|PLLC|P\\.C\\.|Inc\\.?|Ltd\\.?|Co\\.))*";
const NAME = `[A-Z][\\w&'.-]*(?:\\s+(?:&|of|for|and|the|[A-Z][\\w&'.-]*)){0,6}${SUFFIX}`;
const CHIP = new RegExp(`(${NAME}(?:\\s*\\([^()]{1,24}\\))?)\\+\\d+`, 'g');
// The same chip printed as a bare site address: "www.ustaxfiling.in+3". Lowercase only, ending in a domain ending,
// so "U.S.Wise+1" or "notes.Wise+1" (a sentence end glued to a chip) are not read as addresses.
const DOMAIN_CHIP = /(?<![A-Za-z0-9.])(?:https?:\/\/)?((?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,12})\+\d+/g;
// A chip name printed twice with no "+N": "Golding & Golding, Golding & Golding,", "Braj Aggarwal, CPA, Braj Aggarwal, CPA,".
const TWICE = new RegExp(`\\b(${NAME})\\s*,\\s*\\1(?![\\w])\\.?,?`, 'g');

/** Google's AI Overview text as the clone reads it, cleaned: cut where the overview ends, source chips removed
 *  (their site names returned as sources), doubled words ("EntityCheckEntityCheck") and stray spacing fixed. */
export function cleanAiOverview(raw: string): { text: string; sources: string[] } {
  let t = String(raw || '')
    .replace(/^\s*AI Mode reply for\s+[a-z0-9 .,'&/-]+?\s+(?=[A-Z0-9])/, '') // "AI Mode reply for apr filing services india In India, ..."
    .replace(/^\s*AI (Overview|Mode replied:?)\s*/i, '')
    .replace(/\[Highlight (start|end)\]\s*/gi, '');
  const end = t.search(OVERVIEW_END);
  if (end >= 0) t = t.slice(0, end);
  const sources: string[] = [];
  const add = (name: string) => {
    const n = name.replace(/\s+/g, ' ').replace(/^www\./i, '').trim();
    if (n.length >= 2 && !sources.some((x) => x.toLowerCase() === n.toLowerCase())) sources.push(n);
  };
  // A sentence's full stop glued to the chip: "... the PDF.www.incometaxindia.gov.in+2", "... filing window.crossbordertaxdesk.com+2".
  t = t.replace(/([A-Za-z0-9)])\.(?=www\.)/g, '$1. ');
  t = t.replace(DOMAIN_CHIP, (_m, host: string) => {
    const labels = host.split('.');
    const rest = labels.slice(1).join('.');
    // "window.crossbordertaxdesk.com": the first word ends the sentence when what follows is itself a site address
    // (not a bare ending such as gov.in or co.in, so incometaxindia.gov.in stays whole).
    if (labels.length >= 3 && labels[0] !== 'www' && !/^(?:co|com|gov|org|net|ac|edu|nic|res|gen|firm|ind)\.[a-z]{2}$/.test(rest)) {
      add(rest);
      return `${labels[0]}. `;
    }
    add(host);
    return ' ';
  });
  t = t.replace(CHIP, (_m, name: string) => {
    // The chip sits right after a sentence with no space ("... Presence Test.India For NRI+2", "... in the U.S.Wise+1"):
    // the words up to the last full stop before a capitalised word belong to the text, only what follows is the name.
    const glued = name.match(/^([\s\S]*\S)\.([A-Z][a-z][\s\S]*)$/);
    if (glued) { add(glued[2]); return `${glued[1]}. `; }
    add(name);
    return ' ';
  });
  t = t.replace(TWICE, (_m, name: string) => { add(name); return ' '; });
  t = t.replace(/\s*\u2014\s*/g, ', ') // em dashes: the writer must not pick them up
    .replace(/\b([A-Z][A-Za-z]{2,})\1\b/g, '$1') // EntityCheckEntityCheck
    .replace(/([a-z0-9)])\.([A-Z])/g, '$1. $2') // "returns.Operations" -> "returns. Operations"
    .replace(/([a-z]{3,})([A-Z][a-z]{2,})/g, '$1 $2') // "employeesOperate" -> "employees Operate" (not YouTube, McKenzie)
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return { text: t, sources: sources.slice(0, 10) };
}
