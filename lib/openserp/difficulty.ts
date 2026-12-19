// Keyword difficulty (0-100) computed from the top results, because no free source gives SE Ranking's number.
// It is a proxy: the more of the top 10 are large, hard-to-beat domains, the higher. Calibrate it against SE Ranking's
// difficulty on the keywords you already have (compare.ts) before relying on it.
const BIG = /(^|\.)(wikipedia\.org|irs\.gov|usa\.gov|\w+\.gov|\w+\.gov\.in|incometax\.gov\.in|nerdwallet\.com|investopedia\.com|forbes\.com|turbotax\.intuit\.com|intuit\.com|hrblock\.com|legalzoom\.com|youtube\.com|reddit\.com|quora\.com|linkedin\.com|medium\.com|cleartax\.in|taxguru\.in|economictimes\.indiatimes\.com|timesofindia\.indiatimes\.com|bankbazaar\.com|policybazaar\.com|nytimes\.com|cnbc\.com|bloomberg\.com|amazon\.com|facebook\.com)$/i;
export function difficulty(domains: string[]): number {
  const top = domains.slice(0, 10);
  if (!top.length) return 0;
  const big = top.filter((d) => BIG.test(d)).length;
  const distinct = new Set(top).size;
  // 70 points for the share of big domains, 30 for how few different sites hold the page (a few sites owning it is hard to enter).
  return Math.round((big / top.length) * 70 + ((10 - Math.min(10, distinct)) / 10) * 30 + (top.length < 10 ? 0 : 0));
}
