function getToken() {
  const token = process.env.CLARITY_API_TOKEN;
  if (!token) throw new Error('CLARITY_API_TOKEN is not set in .env');
  return token;
}

// Clarity's Data Export API only allows numOfDays 1, 2, or 3, and up to 3 breakdown
// dimensions (e.g. "Browser", "Device", "URL"). No dimensions = one overall summary row set.
async function getInsights({ numOfDays = 3, dimensions = [] }: any = {}) {
  const url = new URL('https://www.clarity.ms/export-data/api/v1/project-live-insights');
  url.searchParams.set('numOfDays', String(numOfDays));
  dimensions.slice(0, 3).forEach((d, i) => url.searchParams.set(`dimension${i + 1}`, d));

  const call = () => fetch(url.toString(), {
    signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  // A dropped connection is tried once more; "fetch failed" alone says nothing, so name the cause
  // (ENOTFOUND = the server's DNS cannot find Clarity; ETIMEDOUT / ECONNRESET = network).
  const res = await call().catch(async () => {
    await new Promise((r) => setTimeout(r, 2000));
    return call().catch((e: any) => { throw new Error(`Clarity could not be reached: ${e?.cause?.code || e?.cause?.message || e?.message || e}`); });
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Clarity API error (${res.status}): ${body}`);
  }

  return res.json();
}

export { getInsights };
